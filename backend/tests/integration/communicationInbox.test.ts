import { buildConversationSummaries } from '../../src/services/communication.service';

const communication = (id: string, leadId: string, timestamp: string, direction: 'INBOUND' | 'OUTBOUND' = 'OUTBOUND') => ({
  kind: 'COMMUNICATION' as const, id, lead: { id: leadId, fullName: leadId, phone: null, email: null }, channel: 'WHATSAPP', direction, status: 'SENT', provider: 'twilio_whatsapp', providerMessageId: `SM_${id}`, threadId: null, body: id, timestamp,
});

const activity = (id: string, leadId: string, timestamp: string, title = 'Lead created') => ({
  kind: 'ACTIVITY' as const, id, lead: { id: leadId, fullName: leadId, phone: null, email: null }, channel: 'ACTIVITY', type: 'SYSTEM', subject: title, body: title, metadata: null, timestamp,
});

describe('Communication Inbox latest-message sorting', () => {
  it('moves a new inbound WhatsApp message to position one', () => {
    const rows = buildConversationSummaries([
      communication('older', 'lead-old', '2026-12-29T10:00:00.000Z'),
      communication('new-inbound', 'lead-new', '2026-12-29T10:01:00.000Z', 'INBOUND'),
    ]);
    expect(rows.map((row) => row.id)).toEqual(['new-inbound', 'older']);
  });

  it('moves a new outbound message to position one and keeps one row per conversation', () => {
    const rows = buildConversationSummaries([
      communication('old-message', 'lead-old', '2026-12-29T10:00:00.000Z'),
      communication('new-outbound', 'lead-new', '2026-12-29T10:02:00.000Z'),
      communication('same-thread-older', 'lead-new', '2026-12-29T09:59:00.000Z'),
    ]);
    expect(rows.map((row) => row.id)).toEqual(['new-outbound', 'old-message']);
  });

  it('does not create a left-panel conversation from an activity without a message', () => {
    const rows = buildConversationSummaries([
      activity('activity-only', 'lead-empty', '2026-12-29T10:03:00.000Z'),
      communication('message', 'lead-message', '2026-12-29T10:01:00.000Z'),
    ]);
    expect(rows.map((row) => row.id)).toEqual(['message']);
  });

  it('keeps equal timestamps stable', () => {
    const rows = buildConversationSummaries([
      communication('first', 'lead-first', '2026-12-29T10:00:00.000Z'),
      communication('second', 'lead-second', '2026-12-29T10:00:00.000Z'),
    ]);
    expect(rows.map((row) => row.id)).toEqual(['first', 'second']);
  });
});
