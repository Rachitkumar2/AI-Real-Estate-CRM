import {
  ActivityType,
  CommunicationChannel,
  CommunicationDirection,
  CommunicationStatus,
} from '@prisma/client';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';
import { twilioWhatsAppAdapter } from '../integrations/whatsapp/twilioWhatsapp.adapter';
import { handleTwilioInbound, handleTwilioStatus } from './twilioInbound.service';
import { hasCurrentConsent } from './consent.service';

const contentSidPattern = /^HX[0-9a-f]{32}$/i;
const templateVariablePattern = /\{\{\s*([1-9]\d{0,2})\s*\}\}/g;
const templateVariables = (body: string) => [...new Set(Array.from(body.matchAll(templateVariablePattern), (match) => match[1]))];

const mapTwilioStatusToEnum = (status?: string): CommunicationStatus => {
  switch ((status ?? '').toLowerCase()) {
    case 'sent':
      return CommunicationStatus.SENT;
    case 'delivered':
      return CommunicationStatus.DELIVERED;
    case 'read':
      return CommunicationStatus.READ;
    case 'failed':
    case 'undelivered':
      return CommunicationStatus.FAILED;
    default:
      return CommunicationStatus.QUEUED;
  }
};

export const whatsappService = {
  async listProviderTemplates(organizationId: string) {
    const templates = await prisma.messageTemplate.findMany({
      where: { organizationId, channel: 'WHATSAPP', isApproved: true, providerTemplateId: { not: null } },
      select: { name: true, body: true, providerTemplateId: true },
      orderBy: { name: 'asc' },
    });
    return templates.filter(({ providerTemplateId }) => contentSidPattern.test(providerTemplateId ?? ''))
      .map(({ name, body }) => ({ name, body, variables: templateVariables(body) }));
  },

  async sendWhatsAppMessage(
    organizationId: string,
    userId: string,
    input: {
      leadId: string;
      body?: string;
      templateName?: string;
      templateVariables?: Record<string, string>;
      mediaUrl?: string;
    }
  ) {
    const lead = await prisma.lead.findFirst({
      where: { id: input.leadId, organizationId },
    });
    if (!lead) {
      throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    }
    if (!lead.consentWhatsApp || !await hasCurrentConsent(organizationId, lead.id, CommunicationChannel.WHATSAPP)) {
      throw new AppError('Lead has opted out of WhatsApp messages', 400, 'WHATSAPP_OPT_OUT');
    }

    let messageBody = input.body ?? '';
    let contentSid: string | undefined;
    if (input.templateName) {
      const template = await prisma.messageTemplate.findFirst({
        where: {
          organizationId,
          name: input.templateName,
          channel: CommunicationChannel.WHATSAPP,
          isApproved: true,
        },
      });
      if (!template) {
        throw new AppError('Approved WhatsApp template not found', 404, 'TEMPLATE_NOT_FOUND');
      }
      contentSid = template.providerTemplateId ?? undefined;
      if (contentSid) {
        if (!contentSidPattern.test(contentSid)) {
          throw new AppError('The approved template has an invalid Twilio Content SID', 400, 'TEMPLATE_CONTENT_SID_INVALID');
        }
        const variables = templateVariables(template.body);
        const supplied = input.templateVariables ?? {};
        if (variables.length !== Object.keys(supplied).length || variables.some((key) => !Object.hasOwn(supplied, key))) {
          throw new AppError('Fill all variables required by the approved template', 400, 'TEMPLATE_VARIABLES_INVALID');
        }
        messageBody = template.body.replace(templateVariablePattern, (_placeholder, key: string) => supplied[key]);
      } else {
        if (Object.keys(input.templateVariables ?? {}).length) {
          throw new AppError('This template is available for session replies only', 400, 'TEMPLATE_CONTENT_SID_REQUIRED');
        }
        messageBody = template.body.replace(/\{\{name\}\}/g, () => lead.fullName);
      }
    }

    const recordedBody = messageBody || '[Media attachment]';
    let sendResult;
    try {
      sendResult = await twilioWhatsAppAdapter.sendMessage({
        to: lead.phone, body: messageBody, mediaUrl: input.mediaUrl,
        ...(contentSid ? { contentSid, contentVariables: input.templateVariables } : {}),
      });
    } catch (error) {
      if (error instanceof AppError && error.code === 'TWILIO_WHATSAPP_ERROR') {
        const providerStatus = (error.details as { status?: number } | undefined)?.status;
        // Only definitive provider rejections can be safely represented as failed sends.
        if (providerStatus !== undefined && providerStatus >= 400 && providerStatus < 500 && providerStatus !== 408) {
          await prisma.communication.create({ data: {
            organizationId, leadId: lead.id, userId, channel: 'WHATSAPP', direction: 'OUTBOUND',
            status: 'FAILED', provider: twilioWhatsAppAdapter.providerName, body: recordedBody,
            mediaUrl: input.mediaUrl, errorMessage: 'Twilio rejected the WhatsApp submission.',
          } });
        }
      }
      throw error;
    }

    const now = new Date();
    const sendStatus = mapTwilioStatusToEnum(sendResult.rawStatus);
    const status = sendStatus === CommunicationStatus.DELIVERED || sendStatus === CommunicationStatus.READ
      ? CommunicationStatus.SENT : sendStatus;
    const communication = await prisma.$transaction(async (tx) => {
      const comm = await tx.communication.create({
        data: {
          organizationId,
          leadId: lead.id,
          userId,
          channel: CommunicationChannel.WHATSAPP,
          direction: CommunicationDirection.OUTBOUND,
          status,
          provider: sendResult.provider,
          providerMessageId: sendResult.providerMessageId,
          body: recordedBody,
          mediaUrl: input.mediaUrl ?? null,
          sentAt: status === CommunicationStatus.SENT ? sendResult.sentAt : null,
        },
      });

      if (status === CommunicationStatus.SENT) await tx.lead.update({
        where: { id: lead.id },
        data: {
          lastContactAt: now,
          ...(lead.firstResponseAt ? {} : { firstResponseAt: now }),
        },
      });

      await tx.activity.create({
        data: {
          organizationId,
          leadId: lead.id,
          userId,
          type: ActivityType.WHATSAPP,
          title: status === CommunicationStatus.SENT ? 'WhatsApp message sent'
            : status === CommunicationStatus.FAILED ? 'WhatsApp message failed' : 'WhatsApp message queued',
          description: recordedBody.slice(0, 200),
          metadata: { providerMessageId: sendResult.providerMessageId },
        },
      });

      return comm;
    });

    return communication;
  },

  handleInboundWebhook(payload: Record<string, unknown>) {
    return handleTwilioInbound('WHATSAPP', payload);
  },

  handleStatusWebhook(payload: Record<string, unknown>) {
    return handleTwilioStatus('WHATSAPP', payload, mapTwilioStatusToEnum);
  },

  async getLeadWhatsAppHistory(organizationId: string, leadId: string) {
    const lead = await prisma.lead.findFirst({
      where: { id: leadId, organizationId },
    });
    if (!lead) {
      throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    }

    return prisma.communication.findMany({
      where: {
        organizationId,
        leadId,
        channel: CommunicationChannel.WHATSAPP,
      },
      orderBy: { createdAt: 'asc' },
      include: {
        user: { select: { id: true, name: true } },
      },
    });
  },
};
