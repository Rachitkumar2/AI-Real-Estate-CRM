import { CommunicationChannel, type Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import { logger } from '../config/logger';
import { AppError } from '../utils/AppError';
import { twilioWhatsAppAdapter } from '../integrations/whatsapp/twilioWhatsapp.adapter';
import { twilioSmsAdapter } from '../integrations/sms/twilioSms.adapter';
import { exotelAdapter } from '../integrations/telephony/exotel.adapter';
import type { InboxQuery, LeadHistoryQuery } from '../validators/communication.validator';
import { gmailReadScope, gmailService } from './gmail.service';
import { env } from '../config/env';
import { visibleCommunication } from './gmail.visibility';
import { canViewWorkActivity } from './lead.service';

type InboxItem = {
  kind: 'COMMUNICATION' | 'CALL' | 'ACTIVITY';
  id: string;
  lead: { id: string; fullName: string; phone: string | null; email: string | null; priority?: string; nextFollowUpAt?: Date | null } | null;
  channel: NonNullable<LeadHistoryQuery['channel']>;
  direction?: string;
  status?: string;
  provider?: string;
  providerMessageId?: string | null;
  threadId?: string | null;
  subject?: string | null;
  body?: string | null;
  mediaUrl?: string | null;
  fromAddress?: string | null;
  toAddress?: string | null;
  timestamp: Date | string;
  durationSeconds?: number | null;
  recording?: { id: string; status: string; durationSeconds: number | null; consentObtained: boolean } | null;
  type?: string;
  conversationKey?: string;
  receivedAt?: Date;
  unreadCount?: number;
  isAmbiguousMatch?: boolean;
};

const messageChannels = [CommunicationChannel.WHATSAPP, CommunicationChannel.SMS, CommunicationChannel.EMAIL];
const communicationAuditTypes = ['WHATSAPP', 'SMS', 'EMAIL', 'CALL'] as const;
const leadFields = { id: true, fullName: true, phone: true, email: true, priority: true, nextFollowUpAt: true };
const unresolvedInbound = { direction: 'INBOUND', leadId: null, isAmbiguousMatch: true, ...visibleCommunication } as const;

function matchingLeadContacts(message: { organizationId: string; channel: CommunicationChannel; fromAddress: string | null; provider: string; threadId: string | null }) {
  const matches: Prisma.LeadWhereInput[] = [];
  if (message.fromAddress) {
    matches.push(message.channel === 'EMAIL'
      ? { email: { equals: message.fromAddress, mode: 'insensitive' } }
      : { phone: message.fromAddress });
  }
  if (message.channel === 'EMAIL' && message.threadId) {
    matches.push({ communications: { some: {
      organizationId: message.organizationId, channel: 'EMAIL', provider: message.provider, threadId: message.threadId,
      ...visibleCommunication,
    } } });
  }
  return matches;
}
const timestamp = (item: InboxItem) => new Date(item.timestamp).getTime();
const conversationKey = (item: InboxItem) => {
  const contact = item.lead?.id ?? `unlinked:${item.id}`;
  return `${item.channel}:${contact}`;
};

function matchesSearch(item: InboxItem, search: string) {
  const values = [item.lead?.fullName, item.lead?.email, item.lead?.phone, item.subject, item.body, item.fromAddress, item.toAddress];
  const words = search.toLowerCase().split(/\s+/);
  if (words.every((word) => values.some((value) => value?.toLowerCase().includes(word)))) return true;
  if (!/^[+\d()\s-]+$/.test(search)) return false;
  const digits = search.replace(/\D/g, '');
  return !!digits && [item.lead?.phone, item.fromAddress, item.toAddress].some((value) => value?.replace(/\D/g, '').includes(digits));
}

export function buildConversationSummaries(items: InboxItem[], search = '', cursors?: Map<string, Date>): InboxItem[] {
  const latest = new Map<string, InboxItem>();
  const searchable = new Set<string>();
  const unread = new Map<string, number>();

  for (const item of items) {
    const key = conversationKey(item);
    const existing = latest.get(key);
    if (!existing || timestamp(item) > timestamp(existing)) latest.set(key, item);
    if (!search || matchesSearch(item, search)) searchable.add(key);
    if (cursors && item.direction === 'INBOUND' && item.receivedAt && item.receivedAt.getTime() > (cursors.get(key)?.getTime() ?? 0)) {
      unread.set(key, (unread.get(key) ?? 0) + 1);
    }
  }

  return [...latest.entries()]
    .filter(([key]) => searchable.has(key))
    .map(([key, item]) => ({ ...item, conversationKey: key, ...(cursors ? { unreadCount: unread.get(key) ?? 0 } : {}) }))
    .sort((left, right) => timestamp(right) - timestamp(left));
}

async function getEvents(organizationId: string, scope: LeadHistoryQuery & { leadId?: string }, agentId?: string) {
  const { channel, leadId } = scope;
  const where = { organizationId, ...(leadId ? { leadId } : {}) };
  const workScope = { ...where, assignedToId: agentId };
  const includeMessages = channel !== 'CALL' && channel !== 'ACTIVITY';
  const includeActivities = !channel || channel === 'ACTIVITY';
  const includeCalls = !channel || channel === 'CALL';
  const [messages, calls, activities, tasks, visits] = await Promise.all([
    includeMessages ? prisma.communication.findMany({
      where: { ...where, ...visibleCommunication,
        channel: channel ? channel as (typeof messageChannels)[number] : { in: messageChannels } },
      include: { lead: { select: leadFields } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 500,
    }) : [],
    includeCalls ? prisma.call.findMany({
      where, include: { lead: { select: leadFields }, recording: { select: { id: true, status: true, durationSeconds: true, consentObtained: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 500,
    }) : [],
    includeActivities ? prisma.activity.findMany({
      where: { ...where, type: { notIn: [...communicationAuditTypes] } },
      include: { lead: { select: leadFields } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 500,
    }) : [],
    includeActivities && agentId ? prisma.task.findMany({ where: workScope, select: { id: true } }) : [],
    includeActivities && agentId ? prisma.siteVisit.findMany({ where: workScope, select: { id: true } }) : [],
  ]);

  const taskIds = new Set(tasks.map(({ id }) => id));
  const visitIds = new Set(visits.map(({ id }) => id));
  const items: InboxItem[] = [
    ...messages.map((item) => ({
      kind: 'COMMUNICATION' as const, id: item.id, lead: item.lead, channel: item.channel,
      direction: item.direction, status: item.status, provider: item.provider,
      providerMessageId: item.providerMessageId, threadId: item.threadId, subject: item.subject, body: item.body,
      mediaUrl: item.mediaUrl,
      fromAddress: item.fromAddress, toAddress: item.toAddress, timestamp: item.sentAt ?? item.createdAt,
      receivedAt: item.createdAt, isAmbiguousMatch: item.isAmbiguousMatch,
    })),
    ...calls.map((item) => ({
      kind: 'CALL' as const, id: item.id, lead: item.lead, channel: 'CALL' as const, direction: item.direction,
      status: item.status, provider: item.provider, fromAddress: item.fromNumber, toAddress: item.toNumber,
      durationSeconds: item.durationSeconds, recording: item.recording, body: item.notes, timestamp: item.startedAt ?? item.createdAt,
    })),
    ...activities.filter((item) => canViewWorkActivity(item, agentId, taskIds, visitIds)).map((item) => ({
      kind: 'ACTIVITY' as const, id: item.id, lead: item.lead, channel: 'ACTIVITY' as const, type: item.type,
      subject: item.title, body: item.description, timestamp: item.createdAt,
    })),
  ];
  return items;
}

export const communicationService = {
  async capabilities(organizationId: string) {
    const gmailConfigured = gmailService.isConfigured();
    const connection = gmailConfigured ? await gmailService.getConnection(organizationId).catch((err: unknown) => {
      logger.warn({ err, organizationId }, 'Unable to check Gmail connection status');
      return undefined;
    }) : null;
    return {
      whatsappConfigured: twilioWhatsAppAdapter.isConfigured(),
      smsConfigured: twilioSmsAdapter.isConfigured(),
      exotelConfigured: exotelAdapter.isConfigured(),
      gmailConfigured,
      gmailConnected: Boolean(connection),
      gmailAddress: connection?.emailAddress ?? null,
      gmailStatusUnavailable: connection === undefined,
      ...(env.GMAIL_SYNC_LABEL ? { gmailSyncEnabled: true, gmailSyncAuthorized: Boolean(connection?.scope?.split(/\s+/).includes(gmailReadScope)) } : {}),
    };
  },

  async inbox(organizationId: string, query: InboxQuery, userId: string, agentId?: string) {
    const channel = query.channel === 'ALL' ? undefined : query.channel;
    const items = await getEvents(organizationId, { channel, leadId: query.leadId }, agentId);
    const keys = [...new Set(items.filter((item) => item.direction === 'INBOUND' && item.receivedAt).map(conversationKey))];
    const saved = keys.length ? await prisma.inboxReadCursor.findMany({ where: { userId, conversationKey: { in: keys } } }) : [];
    const now = Date.now();
    const rows = buildConversationSummaries(items, query.search, new Map(saved.map(({ conversationKey, through }) => [conversationKey, through])))
      .filter((item) => {
        const due = item.lead?.nextFollowUpAt?.getTime();
        return (!query.status || item.status === query.status) && (!query.hot || item.lead?.priority === 'HIGH')
          && (!query.followUp || (due !== undefined && (query.followUp === 'OVERDUE' ? due < now : due >= now)));
      });
    const start = (query.page - 1) * query.limit;
    return { items: rows.slice(start, start + query.limit),
      pagination: { page: query.page, limit: query.limit, total: rows.length, totalPages: Math.ceil(rows.length / query.limit) } };
  },

  async markRead(organizationId: string, userId: string, messageId: string) {
    const message = await prisma.communication.findFirst({ where: { id: messageId, organizationId, ...visibleCommunication, direction: 'INBOUND' },
      select: { id: true, channel: true, leadId: true, createdAt: true } });
    if (!message) throw new AppError('Message not found', 404, 'MESSAGE_NOT_FOUND');
    const key = `${message.channel}:${message.leadId ?? `unlinked:${message.id}`}`;
    await prisma.$executeRaw`INSERT INTO "InboxReadCursor" ("userId", "conversationKey", "through")
      VALUES (${userId}, ${key}, ${message.createdAt}) ON CONFLICT ("userId", "conversationKey") DO UPDATE
      SET "through" = GREATEST("InboxReadCursor"."through", EXCLUDED."through")`;
  },

  async ambiguousMessageCandidates(organizationId: string, messageId: string) {
    const message = await prisma.communication.findFirst({ where: { id: messageId, organizationId, ...unresolvedInbound } });
    if (!message) throw new AppError('Unlinked message not found', 404, 'MESSAGE_NOT_FOUND');
    return prisma.lead.findMany({
      where: { organizationId, OR: matchingLeadContacts(message) },
      select: { id: true, fullName: true, phone: true, email: true, owner: { select: { name: true } } },
      orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
    });
  },

  async resolveAmbiguousMessage(organizationId: string, userId: string, messageId: string, leadId: string) {
    return prisma.$transaction(async (tx) => {
      const message = await tx.communication.findFirst({ where: { id: messageId, organizationId, ...unresolvedInbound } });
      if (!message) throw new AppError('Unlinked message not found', 404, 'MESSAGE_NOT_FOUND');
      const lead = await tx.lead.findFirst({ where: { id: leadId, organizationId }, select: { id: true } });
      if (!lead) throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
      const match = await tx.lead.findFirst({
        where: { id: leadId, organizationId, OR: matchingLeadContacts(message) }, select: { id: true },
      });
      if (!match) throw new AppError('Select a lead with matching contact details or email thread.', 400, 'INVALID_MESSAGE_MATCH');
      const updated = await tx.communication.updateMany({ where: { id: messageId, organizationId, leadId: null, isAmbiguousMatch: true },
        data: { leadId, isAmbiguousMatch: false } });
      if (!updated.count) throw new AppError('This message has already been reviewed.', 409, 'MESSAGE_ALREADY_LINKED');
      const contactAt = message.sentAt ?? message.createdAt;
      await tx.lead.updateMany({ where: { id: leadId, organizationId, OR: [{ lastContactAt: null }, { lastContactAt: { lt: contactAt } }] }, data: { lastContactAt: contactAt } });
      await tx.activity.create({ data: { organizationId, leadId, userId, type: 'SYSTEM', title: 'Ambiguous inbound message linked', metadata: { communicationId: messageId } } });
    });
  },

  async leadHistory(organizationId: string, leadId: string, query: LeadHistoryQuery, agentId?: string) {
    const lead = await prisma.lead.findFirst({ where: { id: leadId, organizationId }, select: { id: true } });
    if (!lead) throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    const { channel } = query;
    const items = await getEvents(organizationId, { channel, leadId }, agentId);
    return items.filter((item) => channel ? item.channel === channel : item.kind === 'COMMUNICATION')
      .sort((left, right) => timestamp(left) - timestamp(right));
  },
};
