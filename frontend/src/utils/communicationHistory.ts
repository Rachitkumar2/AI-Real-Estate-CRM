import type { CommunicationEvent } from '../types/api';

/** Removes only CRM activity rows that point to a Communication already shown as a message. */
export const conversationHistory = (events: CommunicationEvent[]): CommunicationEvent[] =>
  events.filter((event) => event.kind === 'COMMUNICATION' && ['WHATSAPP', 'SMS', 'EMAIL'].includes(event.channel));

export const retainSelectedConversation = (events: CommunicationEvent[], selected: CommunicationEvent | null): CommunicationEvent | null => {
  if (!selected) return events[0] ?? null;
  return events.find((event) => event.conversationKey && event.conversationKey === selected.conversationKey)
    || events.find((event) => event.id === selected.id)
    || selected;
};

export const shouldScrollToLatest = (forceScroll: boolean, userIsNearBottom: boolean): boolean => forceScroll || userIsNearBottom;
