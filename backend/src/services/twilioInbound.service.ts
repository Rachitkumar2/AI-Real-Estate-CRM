import { ActivityType, CommunicationChannel, CommunicationDirection, CommunicationStatus, LeadSource, SiteVisitReminderStatus } from '@prisma/client';
import { env } from '../config/env';
import { AppError } from '../utils/AppError';
import { nextConsentTimestamp } from './consent.service';
import { findInboundLeads, processInboundWebhook, resolveInboundWorkspace, webhookDestination, webhookPhone } from './inboundWebhook.service';

const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';

const previousMessageStates: Partial<Record<CommunicationStatus, CommunicationStatus[]>> = {
  SENT: ['QUEUED'],
  FAILED: ['QUEUED', 'SENT'],
  DELIVERED: ['QUEUED', 'SENT', 'FAILED'],
  READ: ['QUEUED', 'SENT', 'DELIVERED', 'FAILED'],
};

export function handleTwilioInbound(channel: 'WHATSAPP' | 'SMS', payload: Record<string, unknown>) {
  const externalEventId = text(payload.MessageSid) || text(payload.SmsSid);
  if (!externalEventId) throw new AppError('Invalid Twilio inbound payload', 400, 'INVALID_WEBHOOK_PAYLOAD');

  const whatsapp = channel === 'WHATSAPP';
  const provider = whatsapp ? 'twilio_whatsapp' : 'twilio_sms';
  const channelName = whatsapp ? 'WhatsApp' : 'SMS';
  const accountId = text(payload.AccountSid);
  const sender = webhookPhone(payload.From, whatsapp);
  const destination = webhookDestination(payload.To, whatsapp);

  return processInboundWebhook({ provider: `${provider}_inbound`, externalEventId, eventType: `${channelName.toLowerCase()}.inbound` }, async (tx, event) => {
    const quarantine = async (reason: string) => {
      await event.ignore(reason);
      return { quarantined: true as const, reason };
    };
    if (!accountId || accountId !== env.TWILIO_ACCOUNT_SID) return quarantine('UNVERIFIED_PROVIDER_ACCOUNT');
    if (!destination || !sender) return quarantine('INVALID_ENDPOINT_NUMBER');

    const route = await resolveInboundWorkspace(tx, provider, accountId, destination);
    if ('reason' in route) return quarantine(route.reason);
    const { organizationId } = route;
    const matches = await findInboundLeads(tx, organizationId, sender);
    const mediaUrl = whatsapp ? text(payload.MediaUrl0) || null : null;
    const body = text(payload.Body) || (mediaUrl ? '[Media attachment]' : '');
    const optedOut = text(payload.OptOutType).toUpperCase() === 'STOP' || /^(STOP|STOPALL|UNSUBSCRIBE)$/i.test(body);
    if (matches.length > 1) {
      // The destination identifies the workspace, but only a manager can choose the lead.
      await tx.communication.create({ data: { organizationId, channel, direction: CommunicationDirection.INBOUND,
        status: CommunicationStatus.RECEIVED, provider, providerMessageId: externalEventId, isAmbiguousMatch: true,
        body, mediaUrl, fromAddress: sender, toAddress: destination, sentAt: new Date() } });
      if (optedOut) {
        const where = { organizationId, phone: sender };
        await tx.lead.updateMany({ where, data: whatsapp ? { consentWhatsApp: false } : { consentSms: false } });
        const leads = await tx.lead.findMany({ where, select: { id: true } });
        for (const { id } of leads) {
          const createdAt = await nextConsentTimestamp(tx, organizationId, id);
          await tx.consentHistory.create({ data: { organizationId, leadId: id, channel, allowed: false, source: 'INBOUND_OPT_OUT', createdAt } });
        }
      }
      return quarantine('AMBIGUOUS_WORKSPACE_LEAD');
    }

    const lead = matches[0] ?? await tx.lead.create({ data: {
      organizationId, phone: sender, source: LeadSource[channel],
      fullName: (whatsapp ? text(payload.ProfileName) : '') || `${channelName} Lead (${sender})`,
    }, select: { id: true } });
    const now = new Date();
    const communication = await tx.communication.create({ data: {
      organizationId, leadId: lead.id, channel: CommunicationChannel[channel], direction: CommunicationDirection.INBOUND,
      status: CommunicationStatus.RECEIVED, provider, providerMessageId: externalEventId,
      body, mediaUrl, fromAddress: sender, toAddress: destination, sentAt: now,
    }, select: { id: true } });
    await tx.lead.update({ where: { id: lead.id, organizationId }, data: {
      lastContactAt: now,
      ...(optedOut ? (whatsapp ? { consentWhatsApp: false } : { consentSms: false }) : {}),
    } });
    if (optedOut) {
      const createdAt = await nextConsentTimestamp(tx, organizationId, lead.id);
      await tx.consentHistory.create({ data: { organizationId, leadId: lead.id, channel, allowed: false, source: 'INBOUND_OPT_OUT', createdAt } });
    }
    await tx.activity.create({ data: {
      organizationId, leadId: lead.id, type: ActivityType[channel], title: `${channelName} ${whatsapp ? 'message ' : ''}received`,
      description: body.slice(0, 200), metadata: { providerMessageId: externalEventId, isAmbiguousMatch: false },
    } });
    await event.complete(organizationId, { messageId: externalEventId, channel, optedOut });
    return { quarantined: false as const, communicationId: communication.id, leadId: lead.id };
  });
}

export function handleTwilioStatus(channel: 'WHATSAPP' | 'SMS', payload: Record<string, unknown>, mapStatus: (status: string) => CommunicationStatus) {
  const messageSid = text(payload.MessageSid) || text(payload.SmsSid);
  const statusText = (text(payload.MessageStatus) || text(payload.SmsStatus)).toLowerCase();
  if (!messageSid || !statusText) throw new AppError('Invalid Twilio status payload', 400, 'INVALID_WEBHOOK_PAYLOAD');

  const provider = channel === 'WHATSAPP' ? 'twilio_whatsapp' : 'twilio_sms';
  const externalEventId = `${messageSid}:${statusText}`;
  return processInboundWebhook({ provider: `${provider}_status`, externalEventId, eventType: `${channel.toLowerCase()}.status.${statusText}` }, async (tx, event) => {
    const quarantine = async (reason: string) => {
      await event.ignore(reason);
      return { quarantined: true };
    };
    if (!env.TWILIO_ACCOUNT_SID || text(payload.AccountSid) !== env.TWILIO_ACCOUNT_SID) {
      return quarantine('UNVERIFIED_PROVIDER_ACCOUNT');
    }
    // Delivery receipts rely on the provider ID saved by the tenant-authorized send.
    const matches = await tx.communication.findMany({ where: {
      provider, providerMessageId: messageSid, channel: CommunicationChannel[channel], direction: CommunicationDirection.OUTBOUND,
    }, select: { id: true, organizationId: true, leadId: true, sentAt: true }, take: 2 });
    if (matches.length !== 1) return quarantine(matches.length ? 'AMBIGUOUS_PROVIDER_MESSAGE' : 'UNKNOWN_PROVIDER_MESSAGE');

    const message = matches[0];
    const status = mapStatus(statusText);
    const errorCode = typeof payload.ErrorCode === 'number' ? String(payload.ErrorCode) : text(payload.ErrorCode);
    const errorMessage = /^\d{1,10}$/.test(errorCode) ? `Twilio error ${errorCode}` : '';
    const now = new Date();
    const updated = await tx.communication.updateMany({ where: { id: message.id, organizationId: message.organizationId,
      status: { in: previousMessageStates[status] ?? [] } },
      data: { status, errorMessage: status === 'FAILED' ? errorMessage || 'Twilio reported a delivery failure.' : null,
        ...(status !== 'FAILED' ? { sentAt: message.sentAt ?? now } : {}) } });
    if (updated.count && status !== 'FAILED' && message.leadId) {
      const contactAt = message.sentAt ?? now;
      const lead = { id: message.leadId, organizationId: message.organizationId };
      await tx.lead.updateMany({ where: { ...lead, OR: [{ firstResponseAt: null }, { firstResponseAt: { gt: contactAt } }] },
        data: { firstResponseAt: contactAt } });
      await tx.lead.updateMany({ where: { ...lead, OR: [{ lastContactAt: null }, { lastContactAt: { lt: contactAt } }] },
        data: { lastContactAt: contactAt } });
    }
    const reminderStatus = status === CommunicationStatus.DELIVERED || status === CommunicationStatus.READ
      ? SiteVisitReminderStatus.DELIVERED
      : status === CommunicationStatus.SENT ? SiteVisitReminderStatus.SENT
        : status === CommunicationStatus.FAILED ? SiteVisitReminderStatus.FAILED : null;
    if (updated.count && reminderStatus) await tx.siteVisitReminder.updateMany({
      where: { organizationId: message.organizationId, provider, providerMessageId: messageSid,
        status: { notIn: ['DELIVERED', 'CANCELLED'] } },
      data: { status: reminderStatus, failureReason: errorMessage || null,
        ...(reminderStatus === SiteVisitReminderStatus.DELIVERED ? { deliveredAt: now } : {}),
        ...(reminderStatus === SiteVisitReminderStatus.FAILED ? { failedAt: now } : {}) },
    });
    await event.complete(message.organizationId, { messageId: messageSid, status, ...(errorMessage ? { errorCode } : {}) });
    return { quarantined: false, messageSid, status };
  });
}
