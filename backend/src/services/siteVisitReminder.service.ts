import { CommunicationChannel, CommunicationStatus, Prisma, SiteVisitStatus } from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { twilioSmsAdapter } from '../integrations/sms/twilioSms.adapter';
import { twilioWhatsAppAdapter } from '../integrations/whatsapp/twilioWhatsapp.adapter';
import { AppError } from '../utils/AppError';
import { hasCurrentConsent } from './consent.service';

const openStatuses: SiteVisitStatus[] = ['SCHEDULED', 'RESCHEDULED'];
const maxAttempts = 3;
const visitDetails = {
  lead: { select: { id: true, phone: true, consentWhatsApp: true, consentSms: true } },
  property: { select: { title: true, projectName: true, location: true } },
  organization: { select: { timezone: true } },
} satisfies Prisma.SiteVisitInclude;
const reminderDetails = { siteVisit: { include: visitDetails } } satisfies Prisma.SiteVisitReminderInclude;
type Reminder = Prisma.SiteVisitReminderGetPayload<{ include: typeof reminderDetails }>;

const adapterFor = (channel: CommunicationChannel) => {
  if (channel === 'WHATSAPP') return twilioWhatsAppAdapter;
  if (channel === 'SMS') return twilioSmsAdapter;
  return null;
};

async function eligible(visit: Reminder['siteVisit'], channel: CommunicationChannel, now: Date) {
  const optedIn = channel === 'WHATSAPP' ? visit.lead.consentWhatsApp : channel === 'SMS' && visit.lead.consentSms;
  if (!optedIn || !adapterFor(channel)?.isConfigured() || !await hasCurrentConsent(visit.organizationId, visit.leadId, channel)) return false;
  if (channel !== 'WHATSAPP' || env.TWILIO_SITE_VISIT_CONTENT_SID) return true;
  return Boolean(await prisma.communication.findFirst({ where: { organizationId: visit.organizationId,
    leadId: visit.leadId, channel: 'WHATSAPP', direction: 'INBOUND', provider: 'twilio_whatsapp',
    fromAddress: { in: [visit.lead.phone, `whatsapp:${visit.lead.phone}`] },
    createdAt: { gt: new Date(now.getTime() - 24 * 3600_000), lte: now },
  }, select: { id: true } }));
}

const visitTime = (visit: Reminder['siteVisit']) => visit.scheduledAt.toLocaleString('en-IN', {
  timeZone: visit.organization.timezone, timeZoneName: 'short',
});

function reminderBody(visit: Reminder['siteVisit']) {
  return `Reminder: your visit to ${visit.property.title} (${visit.property.projectName}, ${visit.property.location}) is scheduled for ${visitTime(visit)}.`;
}

async function recordProviderState(item: Reminder, sid: string, status: CommunicationStatus, now: Date,
  verified: boolean, failureReason?: string) {
  const adapter = adapterFor(item.channel);
  if (!adapter) return;
  const fields = {
    provider: adapter.providerName,
    providerMessageId: sid,
    status: status === 'DELIVERED' || status === 'READ' ? 'DELIVERED'
      : status === 'FAILED' ? 'FAILED' : 'SENT',
    ...(status === 'SENT' || status === 'DELIVERED' || status === 'READ' ? { sentAt: item.sentAt ?? now } : {}),
    ...(status === 'DELIVERED' || status === 'READ' ? { deliveredAt: now } : {}),
    failureReason: failureReason ?? null,
    ...(status === 'FAILED' ? { failedAt: now } : {}),
  } satisfies Prisma.SiteVisitReminderUpdateManyMutationInput;
  await prisma.$transaction(async (tx) => {
    const updated = await tx.siteVisitReminder.updateMany({
      where: {
        id: item.id,
        attemptedAt: { not: null },
        OR: [{ providerMessageId: null }, { providerMessageId: sid }],
        status: { in: verified
          ? status === 'DELIVERED' || status === 'READ' ? ['PROCESSING', 'SENT', 'BLOCKED', 'FAILED']
            : ['PROCESSING', 'SENT', 'BLOCKED']
          : ['PROCESSING'] },
      },
      data: fields,
    });
    if (!updated.count) return;
    const messageKey = { organizationId: item.organizationId, provider: adapter.providerName, providerMessageId: sid };
    const communication = {
      status,
      ...(status === 'SENT' || status === 'DELIVERED' || status === 'READ' ? { sentAt: item.sentAt ?? now } : {}),
      errorMessage: failureReason ?? null,
    };
    await tx.communication.upsert({
      where: { organizationId_provider_providerMessageId: messageKey },
      create: { ...messageKey, ...communication, leadId: item.siteVisit.leadId, channel: item.channel,
        direction: 'OUTBOUND', body: reminderBody(item.siteVisit), toAddress: item.siteVisit.lead.phone },
      update: communication,
    });
  });
}

export const siteVisitReminderService = {
  async processStatus(id: string, sid: string, status: string, errorCode?: string) {
    const states: Partial<Record<string, CommunicationStatus>> = {
      sent: 'SENT', delivered: 'DELIVERED', read: 'READ', failed: 'FAILED', undelivered: 'FAILED',
    };
    const state = Object.hasOwn(states, status) ? states[status] : undefined;
    if (!state) return;
    const item = await prisma.siteVisitReminder.findUnique({ where: { id }, include: reminderDetails });
    if (item) await recordProviderState(item, sid, state, new Date(), true,
      state === 'FAILED' ? `Twilio reported ${status}${errorCode ? ` (code ${errorCode})` : ''}.` : undefined);
  },

  async runCycle(now = new Date()) {
    const leadTime = env.SITE_VISIT_REMINDER_MINUTES * 60_000;
    const latest = new Date(now.getTime() + leadTime);
    const dueVisits = await prisma.siteVisit.findMany({
      where: { status: { in: openStatuses }, scheduledAt: { gt: now, lte: latest } },
      select: { id: true, organizationId: true, scheduledAt: true,
        reminders: { select: { scheduledAt: true } } },
      orderBy: { scheduledAt: 'asc' },
    });
    const newReminders = dueVisits.filter((visit) => !visit.reminders.some((item) => item.scheduledAt.getTime() === visit.scheduledAt.getTime()));
    await prisma.siteVisitReminder.createMany({ skipDuplicates: true, data: newReminders.map((visit) => ({
        organizationId: visit.organizationId, siteVisitId: visit.id, scheduledAt: visit.scheduledAt,
        sendAt: new Date(visit.scheduledAt.getTime() - leadTime), channel: 'WHATSAPP',
    })) });

    // An attempt that outlives its worker might already have reached Twilio.
    // A correlated signed callback can recover it, while another send could duplicate it.
    await prisma.siteVisitReminder.updateMany({
      where: { status: 'PROCESSING', attemptedAt: { lt: new Date(now.getTime() - 10 * 60_000) } },
      data: { status: 'BLOCKED', failedAt: now, failureReason: 'Provider outcome is unknown after interruption.' },
    });

    const pending = await prisma.siteVisitReminder.findMany({
      where: { OR: [{ status: 'PENDING' }, { status: 'BLOCKED', attemptedAt: null }] },
      include: { siteVisit: { select: { status: true, scheduledAt: true } } },
    });
    await prisma.siteVisitReminder.updateMany({
      where: { status: { in: ['PENDING', 'BLOCKED'] }, providerMessageId: null, id: { in: pending
        .filter((item) => !openStatuses.includes(item.siteVisit.status) || item.siteVisit.scheduledAt.getTime() !== item.scheduledAt.getTime())
        .map(({ id }) => id) } },
      data: { status: 'CANCELLED', failureReason: 'The visit was cancelled or rescheduled.' },
    });

    const due = await prisma.siteVisitReminder.findMany({
      where: { OR: [{ status: 'PENDING' }, { status: 'BLOCKED', attemptedAt: null, scheduledAt: { gt: now } }], sendAt: { lte: now } },
      include: reminderDetails,
      orderBy: [{ sendAt: 'asc' }, { id: 'asc' }], take: 100,
    });
    for (const item of due) {
      const pendingWhere = { id: item.id, status: item.status, sendAt: { lte: now } } as const;
      const visit = item.siteVisit;
      if (!openStatuses.includes(visit.status) || visit.scheduledAt.getTime() !== item.scheduledAt.getTime() || visit.scheduledAt <= now) {
        await prisma.siteVisitReminder.updateMany({ where: pendingWhere,
          data: { status: 'CANCELLED', failureReason: 'The visit was cancelled, rescheduled, or has already started.' } });
        continue;
      }
      const channel = await eligible(visit, 'WHATSAPP', now) ? 'WHATSAPP' : await eligible(visit, 'SMS', now) ? 'SMS' : null;
      if (!channel || !env.WEBHOOK_BASE_URL) {
        if (item.status === 'PENDING') await prisma.siteVisitReminder.updateMany({ where: pendingWhere,
          data: { status: 'BLOCKED', failedAt: now, failureReason: !channel
            ? 'No opted-in channel is ready. WhatsApp requires an approved template or an open session.'
            : 'Set WEBHOOK_BASE_URL to receive signed delivery updates.' } });
        continue;
      }
      const callback = `${env.WEBHOOK_BASE_URL.replace(/\/$/, '')}/api/${env.API_VERSION}/webhooks/reminders/${item.id}/status`;
      const claimed = await prisma.siteVisitReminder.updateMany({ where: { ...pendingWhere,
        siteVisit: { status: { in: openStatuses }, scheduledAt: item.scheduledAt } },
        data: { channel, status: 'PROCESSING', attempts: { increment: 1 }, attemptedAt: now, failureReason: null },
      });
      if (!claimed.count) continue;

      const current = await prisma.siteVisitReminder.findUnique({ where: { id: item.id }, include: reminderDetails });
      if (!current) continue;
      if (!openStatuses.includes(current.siteVisit.status) || current.siteVisit.scheduledAt.getTime() !== item.scheduledAt.getTime()) {
        await prisma.siteVisitReminder.updateMany({ where: { id: item.id, status: 'PROCESSING' }, data: { status: 'CANCELLED' } });
        continue;
      }
      if (!await eligible(current.siteVisit, channel, now)) {
        await prisma.siteVisitReminder.updateMany({ where: { id: item.id, status: 'PROCESSING' }, data: {
          status: 'BLOCKED', failedAt: now, failureReason: 'Consent or provider availability changed before dispatch.',
        } });
        continue;
      }
      let result;
      try {
        result = await adapterFor(channel)!.sendMessage({
          to: current.siteVisit.lead.phone, body: reminderBody(current.siteVisit), statusCallback: callback,
          ...(channel === 'WHATSAPP' && env.TWILIO_SITE_VISIT_CONTENT_SID ? {
            contentSid: env.TWILIO_SITE_VISIT_CONTENT_SID,
            contentVariables: { '1': current.siteVisit.property.title, '2': visitTime(current.siteVisit), '3': current.siteVisit.property.location },
          } : {}),
        });
      } catch (error) {
        const status = error instanceof AppError ? (error.details as { status?: number } | undefined)?.status : undefined;
        const transient = status === 429;
        const nextAttempt = new Date(now.getTime() + 60_000 * 2 ** (current.attempts - 1));
        const retry = transient && current.attempts < maxAttempts && nextAttempt < current.scheduledAt;
        await prisma.siteVisitReminder.updateMany({ where: { id: item.id, status: 'PROCESSING' }, data: {
          status: retry ? 'PENDING' : status && status < 500 ? 'FAILED' : 'BLOCKED',
          ...(retry ? { sendAt: nextAttempt } : {}),
          failedAt: now,
          failureReason: transient ? 'Twilio rate limit rejected the request.'
            : status && status < 500 ? `Twilio rejected the request (HTTP ${status}).` : 'Provider outcome is unknown.',
        } });
        continue;
      }
      // The create response links the SID. Delivery requires the signed callback.
      const state = result.status === 'FAILED' ? 'FAILED' : result.status === 'SENT' ? 'SENT' : 'QUEUED';
      await recordProviderState(current, result.providerMessageId, state, result.sentAt, false,
        state === 'FAILED' ? 'Twilio returned a failed send state.' : undefined);
    }
  },
};
