export interface OutboundMessageInput {
  to: string;
  body: string;
  mediaUrl?: string;
  subject?: string;
  threadId?: string;
  statusCallback?: string;
  contentSid?: string;
  contentVariables?: Record<string, string>;
}

export interface OutboundMessageResult {
  provider: string;
  providerMessageId: string;
  status: 'QUEUED' | 'SENT' | 'DELIVERED' | 'FAILED';
  sentAt: Date;
  rawStatus?: string;
}

export interface IMessageProviderAdapter {
  readonly providerName: string;
  isConfigured(): boolean;
  sendMessage(input: OutboundMessageInput): Promise<OutboundMessageResult>;
}
