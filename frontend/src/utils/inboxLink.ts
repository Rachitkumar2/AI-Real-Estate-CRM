import type { InboxChannelFilter } from './communicationHistory';

export type InboxDraft = {
  body: string;
  subject?: string;
  propertyId?: string;
};

export function inboxLink(leadId: string, channel: InboxChannelFilter) {
  return `/inbox?${new URLSearchParams({ channel, leadId })}`;
}
