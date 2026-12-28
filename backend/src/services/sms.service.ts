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
import { twilioSmsAdapter } from '../integrations/sms/twilioSms.adapter';
import { logger } from '../config/logger';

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
    if (!lead.consentSms) {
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
    } catch (err: any) {
      // Persist failed attempt for auditability when provider rejects
      if (err instanceof AppError && err.code === 'TWILIO_SMS_ERROR') {
        await prisma.communication.create({
          data: {
            organizationId,
            leadId: lead.id,
            userId,
            channel: CommunicationChannel.SMS,
            direction: CommunicationDirection.OUTBOUND,
            status: CommunicationStatus.FAILED,
            provider: twilioSmsAdapter.providerName,
            body: messageBody,
            errorMessage: err.message,
            sentAt: new Date(),
          },
        });
      }
      throw err;
    }

    const now = new Date();
    return prisma.$transaction(async (tx) => {
      const comm = await tx.communication.create({
        data: {
          organizationId,
          leadId: lead.id,
          userId,
          channel: CommunicationChannel.SMS,
          direction: CommunicationDirection.OUTBOUND,
          status: mapTwilioStatusToEnum(sendResult.rawStatus),
          provider: sendResult.provider,
          providerMessageId: sendResult.providerMessageId,
          body: messageBody,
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
          type: ActivityType.SMS,
          title: 'SMS sent',
          description: messageBody.slice(0, 200),
          metadata: { providerMessageId: sendResult.providerMessageId },
        },
      });

      return comm;
    });
  },

  async handleInboundWebhook(payload: Record<string, any>) {
    const messageSid = String(payload.MessageSid || payload.SmsSid || '').trim();
    const fromRaw = String(payload.From || '').trim();
    const body = String(payload.Body || '').trim();

    if (!messageSid || !fromRaw) {
      throw new AppError('Invalid Twilio SMS inbound payload', 400, 'INVALID_WEBHOOK_PAYLOAD');
    }

    const provider = 'twilio_sms_inbound';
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

    const normalizedPhone = normalizePhone(fromRaw);
    const matchingLeads = await prisma.lead.findMany({
      where: { phone: normalizedPhone },
      orderBy: { updatedAt: 'desc' },
    });

    let targetLead = matchingLeads[0] ?? null;
    let organizationId = targetLead?.organizationId ?? null;
    const isAmbiguous = matchingLeads.length > 1;

    if (!targetLead) {
      const defaultOrg = await prisma.organization.findFirst({
        orderBy: { createdAt: 'asc' },
      });
      if (!defaultOrg) {
        throw new AppError('No organization exists to receive inbound SMS', 500, 'NO_ORGANIZATION');
      }
      organizationId = defaultOrg.id;
      targetLead = await prisma.lead.create({
        data: {
          organizationId,
          fullName: `SMS Lead (${normalizedPhone})`,
          phone: normalizedPhone,
          source: LeadSource.SMS,
        },
      });
    }

    const now = new Date();
    return prisma.$transaction(async (tx) => {
      const event = await tx.webhookEvent.create({
        data: {
          organizationId,
          provider,
          externalEventId: messageSid,
          eventType: 'sms.inbound',
          payload,
          status: WebhookStatus.PROCESSED,
          processedAt: now,
        },
      });

      const comm = await tx.communication.create({
        data: {
          organizationId: organizationId!,
          leadId: targetLead!.id,
          channel: CommunicationChannel.SMS,
          direction: CommunicationDirection.INBOUND,
          status: CommunicationStatus.RECEIVED,
          provider: 'twilio_sms',
          providerMessageId: messageSid,
          body,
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
          type: ActivityType.SMS,
          title: 'SMS received',
          description: body.slice(0, 200),
          metadata: {
            providerMessageId: messageSid,
            isAmbiguousMatch: isAmbiguous,
          },
        },
      });

      return { duplicate: false, eventId: event.id, communicationId: comm.id, leadId: targetLead!.id };
    });
  },

  async handleStatusWebhook(payload: Record<string, any>) {
    const messageSid = String(payload.MessageSid || payload.SmsSid || '').trim();
    const messageStatus = String(payload.MessageStatus || payload.SmsStatus || '').trim();
    const errorCode = payload.ErrorCode ? String(payload.ErrorCode) : null;
    const errorMessage = payload.ErrorMessage ? String(payload.ErrorMessage) : null;

    if (!messageSid || !messageStatus) {
      throw new AppError('Invalid Twilio SMS status payload', 400, 'INVALID_WEBHOOK_PAYLOAD');
    }

    const provider = 'twilio_sms_status';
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
      where: { providerMessageId: messageSid, channel: CommunicationChannel.SMS },
    });

    const formattedError =
      errorCode || errorMessage ? `${errorCode ?? ''} ${errorMessage ?? ''}`.trim() : null;

    await prisma.$transaction(async (tx) => {
      await tx.webhookEvent.create({
        data: {
          organizationId: comm?.organizationId ?? null,
          provider,
          externalEventId,
          eventType: `sms.status.${messageStatus.toLowerCase()}`,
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
        logger.warn({ messageSid, messageStatus }, 'Status callback for unknown SMS MessageSid');
      }
    });

    return { duplicate: false, messageSid, status: mappedStatus };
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
