import type { CommunicationChannel, CommunicationEvent } from '../types/api';

export type InboxChannelFilter = 'ALL' | CommunicationChannel;
type InboxEvent = CommunicationEvent & { channel: CommunicationChannel };

const channelKinds: Record<CommunicationChannel, string> = {
  WHATSAPP: 'COMMUNICATION', SMS: 'COMMUNICATION', EMAIL: 'COMMUNICATION', CALL: 'CALL', ACTIVITY: 'ACTIVITY',
};

export function conversationKey(event: InboxEvent): string {
  return `${event.channel}:${event.lead?.id ?? `unlinked:${event.id}`}`;
}

function matchesInboxChannel(event: CommunicationEvent, filter: InboxChannelFilter): event is InboxEvent {
  return Object.hasOwn(channelKinds, event.channel) && event.kind === channelKinds[event.channel as CommunicationChannel]
    && (filter === 'ALL' || event.channel === filter);
}

export const inboxConversations = (events: CommunicationEvent[], filter: InboxChannelFilter): InboxEvent[] => {
  const seen = new Set<string>();
  return events.filter((event): event is InboxEvent => {
    if (!matchesInboxChannel(event, filter)) return false;
    const key = conversationKey(event);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

export const conversationHistory = (events: CommunicationEvent[], channel?: CommunicationChannel, leadId?: string): InboxEvent[] => {
  const seen = new Set<string>();
  return events.filter((event): event is InboxEvent => {
    if (!matchesInboxChannel(event, channel ?? 'ALL') || (!channel && event.kind !== 'COMMUNICATION')
      || (leadId !== undefined && event.lead?.id !== leadId)) return false;
    const key = `${event.kind}:${event.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

export const retainSelectedConversation = (events: CommunicationEvent[], selected: CommunicationEvent | null): CommunicationEvent | null => {
  if (!selected) return events[0] ?? null;
  return events.find((event) => event.conversationKey && event.conversationKey === selected.conversationKey)
    || events.find((event) => event.id === selected.id)
    || events[0]
    || null;
};

export const shouldScrollToLatest = (forceScroll: boolean, userIsNearBottom: boolean): boolean => forceScroll || userIsNearBottom;
