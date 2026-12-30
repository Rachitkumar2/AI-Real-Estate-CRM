import {
  ActivityType,
  CommunicationChannel,
  CommunicationDirection,
  CommunicationStatus,
} from '@prisma/client';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';
import { twilioSmsAdapter } from '../integrations/sms/twilioSms.adapter';
import { handleTwilioInbound, handleTwilioStatus } from './twilioInbound.service';
import { hasCurrentConsent } from './consent.service';

const mapTwilioStatusToEnum = (status?: string): CommunicationStatus => {
  switch ((status ?? '').toLowerCase()) {
    case 'sent':
      return CommunicationStatus.SENT;
    case 'delivered':
      return CommunicationStatus.DELIVERED;
    case 'failed':
    case 'undelivered':
      return CommunicationStatus.FAILED;
    default:
      return CommunicationStatus.QUEUED;
  }
};

export const smsService = {
  async sendSms(
    organizationId: string,
    userId: string,
    input: { leadId: string; body?: string; templateName?: string }
  ) {
    const lead = await prisma.lead.findFirst({
      where: { id: input.leadId, organizationId },
    });
    if (!lead) {
      throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    }
    if (!lead.consentSms || !await hasCurrentConsent(organizationId, lead.id, CommunicationChannel.SMS)) {
      throw new AppError('Lead has opted out of SMS messages', 400, 'SMS_OPT_OUT');
    }

    let messageBody = input.body ?? '';
    if (!messageBody && input.templateName) {
      const template = await prisma.messageTemplate.findFirst({
        where: {
          organizationId,
          name: input.templateName,
          channel: CommunicationChannel.SMS,
          isApproved: true,
        },
      });
      if (!template) {
        throw new AppError('Approved SMS template not found', 404, 'TEMPLATE_NOT_FOUND');
      }
      messageBody = template.body.replace(/\{\{name\}\}/g, lead.fullName);
    }

    let sendResult;
    try {
      sendResult = await twilioSmsAdapter.sendMessage({
        to: lead.phone,
        body: messageBody,
      });
    } catch (err) {
      if (err instanceof AppError && err.code === 'TWILIO_SMS_ERROR') {
        const providerStatus = (err.details as { status?: number } | undefined)?.status;
        // A timeout or upstream failure can leave acceptance unknown.
        if (providerStatus !== undefined && providerStatus >= 400 && providerStatus < 500 && providerStatus !== 408) await prisma.communication.create({
          data: {
            organizationId,
            leadId: lead.id,
            userId,
            channel: CommunicationChannel.SMS,
            direction: CommunicationDirection.OUTBOUND,
            status: CommunicationStatus.FAILED,
            provider: twilioSmsAdapter.providerName,
            body: messageBody,
            errorMessage: 'Twilio rejected the SMS submission.',
          },
        });
      }
      throw err;
    }

    const now = new Date();
    const sendStatus = mapTwilioStatusToEnum(sendResult.rawStatus);
    const status = sendStatus === CommunicationStatus.DELIVERED ? CommunicationStatus.SENT : sendStatus;
    return prisma.$transaction(async (tx) => {
      const comm = await tx.communication.create({
        data: {
          organizationId,
          leadId: lead.id,
          userId,
          channel: CommunicationChannel.SMS,
          direction: CommunicationDirection.OUTBOUND,
          status,
          provider: sendResult.provider,
          providerMessageId: sendResult.providerMessageId,
          body: messageBody,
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
          type: ActivityType.SMS,
          title: status === CommunicationStatus.SENT ? 'SMS sent' : status === CommunicationStatus.FAILED ? 'SMS failed' : 'SMS queued',
          description: messageBody.slice(0, 200),
          metadata: { providerMessageId: sendResult.providerMessageId },
        },
      });

      return comm;
    });
  },

  handleInboundWebhook(payload: Record<string, unknown>) {
    return handleTwilioInbound('SMS', payload);
  },

  handleStatusWebhook(payload: Record<string, unknown>) {
    return handleTwilioStatus('SMS', payload, mapTwilioStatusToEnum);
  },

  async getLeadSmsHistory(organizationId: string, leadId: string) {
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
        channel: CommunicationChannel.SMS,
      },
      orderBy: { createdAt: 'asc' },
      include: {
        user: { select: { id: true, name: true } },
      },
    });
  },
};
