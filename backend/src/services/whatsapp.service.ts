import {
  ActivityType,
  CommunicationChannel,
  CommunicationDirection,
  CommunicationStatus,
  LeadSource,
  WebhookStatus,
} from '@prisma/client';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';
import { normalizePhone } from '../utils/phone';
import { twilioWhatsAppAdapter } from '../integrations/whatsapp/twilioWhatsapp.adapter';
import { logger } from '../config/logger';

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

const stripWhatsAppPrefix = (val: string): string => {
  return normalizePhone(val.replace(/^whatsapp:/i, '').trim());
};

export const whatsappService = {
  async sendWhatsAppMessage(
    organizationId: string,
    userId: string,
    input: {
      leadId: string;
      body?: string;
      templateName?: string;
      mediaUrl?: string;
    }
  ) {
    const lead = await prisma.lead.findFirst({
      where: { id: input.leadId, organizationId },
    });
    if (!lead) {
      throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    }
    if (!lead.consentWhatsApp) {
      throw new AppError('Lead has opted out of WhatsApp messages', 400, 'WHATSAPP_OPT_OUT');
    }

    let messageBody = input.body ?? '';
    if (!messageBody && input.templateName) {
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
      messageBody = template.body.replace(/\{\{name\}\}/g, lead.fullName);
    }

    const sendResult = await twilioWhatsAppAdapter.sendMessage({
      to: lead.phone,
      body: messageBody,
      mediaUrl: input.mediaUrl,
    });

    const now = new Date();
    const communication = await prisma.$transaction(async (tx) => {
      const comm = await tx.communication.create({
        data: {
          organizationId,
          leadId: lead.id,
          userId,
          channel: CommunicationChannel.WHATSAPP,
          direction: CommunicationDirection.OUTBOUND,
          status: mapTwilioStatusToEnum(sendResult.rawStatus),
          provider: sendResult.provider,
          providerMessageId: sendResult.providerMessageId,
          body: messageBody,
          mediaUrl: input.mediaUrl ?? null,
          sentAt: sendResult.sentAt,
        },
      });

      await tx.lead.update({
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
          title: 'WhatsApp message sent',
          description: messageBody.slice(0, 200),
          metadata: { providerMessageId: sendResult.providerMessageId },
        },
      });

      return comm;
    });

    return communication;
  },

  async handleInboundWebhook(payload: Record<string, any>) {
    const messageSid = String(payload.MessageSid || payload.SmsSid || '').trim();
    const fromRaw = String(payload.From || '').trim();
    const body = String(payload.Body || '').trim();
    const mediaUrl = payload.MediaUrl0 ? String(payload.MediaUrl0) : null;
    const profileName = payload.ProfileName ? String(payload.ProfileName).trim() : null;

    if (!messageSid || !fromRaw) {
      throw new AppError('Invalid Twilio WhatsApp inbound payload', 400, 'INVALID_WEBHOOK_PAYLOAD');
    }

    const provider = 'twilio_whatsapp_inbound';

    // Idempotency check
    const existingEvent = await prisma.webhookEvent.findUnique({
      where: {
        provider_externalEventId: {
          provider,
          externalEventId: messageSid,
        },
      },
    });
    if (existingEvent) {
      return { duplicate: true, eventId: existingEvent.id };
    }

    const normalizedPhone = stripWhatsAppPrefix(fromRaw);
    const matchingLeads = await prisma.lead.findMany({
      where: { phone: normalizedPhone },
      orderBy: { updatedAt: 'desc' },
    });

    let targetLead = matchingLeads[0] ?? null;
    let organizationId = targetLead?.organizationId ?? null;
    const isAmbiguous = matchingLeads.length > 1;

    if (!targetLead) {
      // Fallback to first organization when an unknown sandbox number replies
      const defaultOrg = await prisma.organization.findFirst({
        orderBy: { createdAt: 'asc' },
      });
      if (!defaultOrg) {
        throw new AppError('No organization exists to receive inbound lead', 500, 'NO_ORGANIZATION');
      }
      organizationId = defaultOrg.id;
      targetLead = await prisma.lead.create({
        data: {
          organizationId,
          fullName: profileName || `WhatsApp Lead (${normalizedPhone})`,
          phone: normalizedPhone,
          source: LeadSource.WHATSAPP,
        },
      });
    }

    const now = new Date();
    const result = await prisma.$transaction(async (tx) => {
      const event = await tx.webhookEvent.create({
        data: {
          organizationId,
          provider,
          externalEventId: messageSid,
          eventType: 'whatsapp.inbound',
          payload,
          status: WebhookStatus.PROCESSED,
          processedAt: now,
        },
      });

      const comm = await tx.communication.create({
        data: {
          organizationId: organizationId!,
          leadId: targetLead!.id,
          channel: CommunicationChannel.WHATSAPP,
          direction: CommunicationDirection.INBOUND,
          status: CommunicationStatus.RECEIVED,
          provider: 'twilio_whatsapp',
          providerMessageId: messageSid,
          body: body || (mediaUrl ? '[Media attachment]' : ''),
          mediaUrl,
          isAmbiguousMatch: isAmbiguous,
          sentAt: now,
        },
      });

      await tx.lead.update({
        where: { id: targetLead!.id },
        data: { lastContactAt: now },
      });

      await tx.activity.create({
        data: {
          organizationId: organizationId!,
          leadId: targetLead!.id,
          type: ActivityType.WHATSAPP,
          title: 'WhatsApp message received',
          description: (body || '[Media attachment]').slice(0, 200),
          metadata: {
            providerMessageId: messageSid,
            isAmbiguousMatch: isAmbiguous,
          },
        },
      });

      return { duplicate: false, eventId: event.id, communicationId: comm.id, leadId: targetLead!.id };
    });

    return result;
  },

  async handleStatusWebhook(payload: Record<string, any>) {
    const messageSid = String(payload.MessageSid || payload.SmsSid || '').trim();
    const messageStatus = String(payload.MessageStatus || payload.SmsStatus || '').trim();
    const errorCode = payload.ErrorCode ? String(payload.ErrorCode) : null;
    const errorMessage = payload.ErrorMessage ? String(payload.ErrorMessage) : null;

    if (!messageSid || !messageStatus) {
      throw new AppError('Invalid Twilio status callback payload', 400, 'INVALID_WEBHOOK_PAYLOAD');
    }

    const provider = 'twilio_whatsapp_status';
    const externalEventId = `${messageSid}:${messageStatus.toLowerCase()}`;

    const existingEvent = await prisma.webhookEvent.findUnique({
      where: {
        provider_externalEventId: {
          provider,
          externalEventId,
        },
      },
    });
    if (existingEvent) {
      return { duplicate: true, eventId: existingEvent.id };
    }

    const mappedStatus = mapTwilioStatusToEnum(messageStatus);
    const comm = await prisma.communication.findFirst({
      where: { providerMessageId: messageSid, channel: CommunicationChannel.WHATSAPP },
    });

    const formattedError =
      errorCode || errorMessage ? `${errorCode ?? ''} ${errorMessage ?? ''}`.trim() : null;

    await prisma.$transaction(async (tx) => {
      await tx.webhookEvent.create({
        data: {
          organizationId: comm?.organizationId ?? null,
          provider,
          externalEventId,
          eventType: `whatsapp.status.${messageStatus.toLowerCase()}`,
          payload,
          status: WebhookStatus.PROCESSED,
          processedAt: new Date(),
        },
      });

      if (comm) {
        await tx.communication.update({
          where: { id: comm.id },
          data: {
            status: mappedStatus,
            ...(formattedError ? { errorMessage: formattedError } : {}),
          },
        });
      } else {
        logger.warn({ messageSid, messageStatus }, 'Status callback for unknown WhatsApp MessageSid');
      }
    });

    return { duplicate: false, messageSid, status: mappedStatus };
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
