import { CommunicationChannel, Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';
import { twilioWhatsAppAdapter } from '../integrations/whatsapp/twilioWhatsapp.adapter';
import { twilioSmsAdapter } from '../integrations/sms/twilioSms.adapter';
import { exotelAdapter } from '../integrations/telephony/exotel.adapter';
import { gmailService } from './gmail.service';
import { filterHiddenGmailActivities, visibleCommunication } from './gmail.visibility';

type InboxItem = {
  kind: 'COMMUNICATION' | 'CALL' | 'ACTIVITY';
  id: string;
  lead?: { id: string; fullName: string; phone: string | null; email: string | null } | null;
  channel: string;
  direction?: string;
  status?: string;
  provider?: string;
  providerMessageId?: string | null;
  threadId?: string | null;
  subject?: string | null;
  body?: string | null;
  fromAddress?: string | null;
  toAddress?: string | null;
  timestamp: Date | string;
  durationSeconds?: number | null;
  recording?: unknown;
  type?: string;
  metadata?: Prisma.JsonValue | null;
  linkedCommunicationId?: string | null;
  conversationKey?: string;
};

const timestampValue = (value: Date | string): number => new Date(value).getTime();

const communicationKey = (item: InboxItem): string => {
  const leadId = item.lead?.id ?? 'unlinked';
  const thread = item.threadId || 'default';
  return `${item.channel}:${leadId}:${thread}`;
};

const stableSortNewest = <T extends { timestamp: Date | string; stableOrder: number }>(items: T[]): T[] =>
  items.sort((left, right) => timestampValue(right.timestamp) - timestampValue(left.timestamp) || left.stableOrder - right.stableOrder);

/** Builds one left-panel conversation row per lead/channel/thread. */
export const buildConversationSummaries = (items: InboxItem[]): InboxItem[] => {
  const communicationsById = new Map(items.filter((item) => item.kind === 'COMMUNICATION').map((item) => [item.id, item]));
  const groups = new Map<string, { communication?: InboxItem; activity?: InboxItem; call?: InboxItem; firstOrder: number }>();

  items.forEach((item, index) => {
    const linkedCommunication = item.kind === 'ACTIVITY' && item.linkedCommunicationId ? communicationsById.get(item.linkedCommunicationId) : undefined;
    const key = linkedCommunication ? communicationKey(linkedCommunication) : item.kind === 'ACTIVITY' ? `ACTIVITY:${item.lead?.id ?? item.id}` : communicationKey(item);
    const group = groups.get(key) ?? { firstOrder: index };
    if (item.kind === 'COMMUNICATION' && (!group.communication || timestampValue(item.timestamp) > timestampValue(group.communication.timestamp))) group.communication = item;
    if (item.kind === 'CALL' && (!group.call || timestampValue(item.timestamp) > timestampValue(group.call.timestamp))) group.call = item;
    if (item.kind === 'ACTIVITY' && (!group.activity || timestampValue(item.timestamp) > timestampValue(group.activity.timestamp))) group.activity = item;
    groups.set(key, group);
  });

  const summaries = [...groups.entries()].filter(([, group]) => group.communication || group.call).map(([key, group]) => {
    // A message/call is authoritative for recency. Activities are only a fallback for activity-only conversations.
    const latest = group.communication ?? group.call ?? group.activity!;
    return { ...latest, conversationKey: key, stableOrder: group.firstOrder };
  });
  return stableSortNewest(summaries).map(({ stableOrder: _stableOrder, ...item }) => item);
};

export const communicationService = {
  async capabilities(organizationId: string) {
    const gmailConnection = await prisma.gmailConnection.findUnique({ where: { organizationId }, select: { emailAddress: true } });
    return { whatsappConfigured: twilioWhatsAppAdapter.isConfigured(), smsConfigured: twilioSmsAdapter.isConfigured(), exotelConfigured: exotelAdapter.isConfigured(), gmailConfigured: gmailService.isConfigured(), gmailConnected: Boolean(gmailConnection), gmailAddress: gmailConnection?.emailAddress ?? null };
  },

  async inbox(organizationId: string, query: { channel?: string; leadId?: string; search?: string; page: number; limit: number; summarize?: boolean }) {
    const channel = query.channel && query.channel !== 'ALL' && query.channel !== 'ACTIVITY' ? query.channel as CommunicationChannel : undefined;
    const search = query.search?.trim();
    const communicationWhere: Prisma.CommunicationWhereInput = { organizationId, ...(channel ? { channel } : {}), ...(query.leadId ? { leadId: query.leadId } : {}), ...(search ? { OR: [{ subject: { contains: search, mode: 'insensitive' } }, { body: { contains: search, mode: 'insensitive' } }, { fromAddress: { contains: search, mode: 'insensitive' } }, { toAddress: { contains: search, mode: 'insensitive' } }, { lead: { fullName: { contains: search, mode: 'insensitive' } } }] } : {}) };
    const [communications, calls, activityCandidates] = await Promise.all([
      query.channel === 'CALL' ? [] : prisma.communication.findMany({ where: { AND: [communicationWhere, visibleCommunication] }, include: { lead: { select: { id: true, fullName: true, phone: true, email: true } } }, orderBy: { createdAt: 'desc' }, take: 500 }),
      channel === CommunicationChannel.CALL || !channel ? prisma.call.findMany({ where: { organizationId, ...(query.leadId ? { leadId: query.leadId } : {}), ...(search ? { lead: { fullName: { contains: search, mode: 'insensitive' } } } : {}) }, include: { lead: { select: { id: true, fullName: true, phone: true, email: true } }, recording: { select: { id: true, status: true, durationSeconds: true, consentObtained: true } } }, orderBy: { createdAt: 'desc' }, take: 500 }) : [],
      query.channel === 'ACTIVITY' || !channel ? prisma.activity.findMany({ where: { organizationId, ...(query.leadId ? { leadId: query.leadId } : {}), ...(search ? { OR: [{ title: { contains: search, mode: 'insensitive' } }, { description: { contains: search, mode: 'insensitive' } }, { lead: { fullName: { contains: search, mode: 'insensitive' } } }] } : {}) }, include: { lead: { select: { id: true, fullName: true, phone: true, email: true } } }, orderBy: { createdAt: 'desc' }, take: 500 }) : [],
    ]);

    const activities = await filterHiddenGmailActivities(organizationId, activityCandidates);
    const communicationIdsByProviderMessageId = new Map((communications as any[]).filter((item) => item.providerMessageId).map((item) => [String(item.providerMessageId), item.id]));
    const rawItems = [
      ...(communications as any[]).map((item) => ({ kind: 'COMMUNICATION', id: item.id, lead: item.lead, channel: item.channel, direction: item.direction, status: item.status, provider: item.provider, providerMessageId: item.providerMessageId, threadId: item.threadId, subject: item.subject, body: item.body, fromAddress: item.fromAddress, toAddress: item.toAddress, isAmbiguousMatch: item.isAmbiguousMatch, timestamp: item.sentAt ?? item.createdAt })),
      ...(calls as any[]).map((item) => ({ kind: 'CALL', id: item.id, lead: item.lead, channel: 'CALL', direction: item.direction, status: item.status, provider: item.provider, fromAddress: item.fromNumber, toAddress: item.toNumber, durationSeconds: item.durationSeconds, recording: item.recording, timestamp: item.startedAt ?? item.createdAt })),
      ...(activities as any[]).map((item) => {
        const providerMessageId = item.metadata && typeof item.metadata === 'object' && 'providerMessageId' in item.metadata ? String((item.metadata as Record<string, unknown>).providerMessageId) : null;
        return { kind: 'ACTIVITY', id: item.id, lead: item.lead, channel: 'ACTIVITY', type: item.type, subject: item.title, body: item.description, metadata: item.metadata, linkedCommunicationId: providerMessageId ? communicationIdsByProviderMessageId.get(providerMessageId) ?? null : null, timestamp: item.createdAt };
      }),
    ] as InboxItem[];

    const activityOnly = query.channel === 'ACTIVITY';
    const items = query.summarize === false ? rawItems : activityOnly ? stableSortNewest(rawItems.filter((item) => item.kind === 'ACTIVITY').map((item, index) => ({ ...item, stableOrder: index }))).map(({ stableOrder: _stableOrder, ...item }) => item) : buildConversationSummaries(rawItems);
    const start = (query.page - 1) * query.limit;
    return { items: items.slice(start, start + query.limit), pagination: { page: query.page, limit: query.limit, total: items.length, totalPages: Math.ceil(items.length / query.limit) } };
  },

  async leadHistory(organizationId: string, leadId: string) {
    const lead = await prisma.lead.findFirst({ where: { id: leadId, organizationId }, select: { id: true } });
    if (!lead) throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    const result = await this.inbox(organizationId, { leadId, page: 1, limit: 500, summarize: false });
    const messages = result.items.filter((item) => item.kind === 'COMMUNICATION' && ['WHATSAPP', 'SMS', 'EMAIL'].includes(item.channel));
    return messages.sort((left, right) => timestampValue(left.timestamp) - timestampValue(right.timestamp));
  },
};
