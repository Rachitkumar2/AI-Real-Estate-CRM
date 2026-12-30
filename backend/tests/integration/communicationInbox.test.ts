import { buildConversationSummaries } from '../../src/services/communication.service';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/config/prisma';

const communication = (id: string, leadId: string, timestamp: string, direction: 'INBOUND' | 'OUTBOUND' = 'OUTBOUND') => ({
  kind: 'COMMUNICATION' as const, id, lead: { id: leadId, fullName: leadId, phone: null, email: null }, channel: 'WHATSAPP' as const, direction, status: 'SENT', provider: 'twilio_whatsapp', providerMessageId: `SM_${id}`, threadId: null, body: id, timestamp,
});

const activity = (id: string, leadId: string, timestamp: string, title = 'Lead created') => ({
  kind: 'ACTIVITY' as const, id, lead: { id: leadId, fullName: leadId, phone: null, email: null }, channel: 'ACTIVITY' as const, type: 'SYSTEM', subject: title, body: title, metadata: null, timestamp,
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

  it('keeps non-message activities in their own conversation', () => {
    const rows = buildConversationSummaries([
      activity('activity-only', 'lead-empty', '2026-12-29T10:03:00.000Z'),
      communication('message', 'lead-message', '2026-12-29T10:01:00.000Z'),
    ]);
    expect(rows.map((row) => row.id)).toEqual(['activity-only', 'message']);
  });

  it('keeps equal timestamps stable', () => {
    const rows = buildConversationSummaries([
      communication('first', 'lead-first', '2026-12-29T10:00:00.000Z'),
      communication('second', 'lead-second', '2026-12-29T10:00:00.000Z'),
    ]);
    expect(rows.map((row) => row.id)).toEqual(['first', 'second']);
  });
});

describe('Communication Inbox channel and tenant scope', () => {
  const app = createApp();
  const suffix = randomUUID().slice(0, 10);
  const organizationIds: string[] = [];
  let token: string;
  let outsideToken: string;
  let leadId: string;
  let organizationId: string;

  beforeAll(async () => {
    const register = async (name: string) => {
      const result = await request(app).post('/api/v1/auth/register').send({
        organizationName: `${name} Inbox ${suffix}`, name: `${name} Manager`,
        email: `${name}-${suffix}@example.test`, password: 'Inbox-fixture-password',
      });
      expect(result.status).toBe(201);
      organizationIds.push(result.body.data.organization.id);
      return result.body.data;
    };
    const primary = await register('Primary');
    const other = await register('Outside');
    token = primary.accessToken;
    outsideToken = other.accessToken;
    organizationId = primary.organization.id;
    const lead = await prisma.lead.create({ data: { organizationId, fullName: 'Inbox Fixture Buyer', phone: '+919811223344' } });
    leadId = lead.id;
    const earlier = new Date('2026-12-29T10:00:00Z');
    const later = new Date('2026-12-29T11:00:00Z');
    await prisma.communication.createMany({ data: [
      { organizationId, leadId, channel: 'WHATSAPP', direction: 'INBOUND', status: 'RECEIVED', provider: 'twilio_whatsapp', providerMessageId: suffix, body: 'Earlier orchard message', sentAt: earlier },
      { organizationId, leadId, channel: 'WHATSAPP', direction: 'OUTBOUND', status: 'DELIVERED', provider: 'twilio_whatsapp', body: 'Latest WhatsApp message', sentAt: later },
      { organizationId, leadId, channel: 'SMS', direction: 'INBOUND', status: 'RECEIVED', provider: 'twilio_sms', body: 'SMS conversation', sentAt: later },
      { organizationId, leadId, channel: 'SMS', direction: 'OUTBOUND', status: 'SENT', provider: 'twilio_sms', body: 'SMS reply', sentAt: earlier },
      { organizationId, leadId, channel: 'EMAIL', direction: 'OUTBOUND', status: 'SENT', provider: 'gmail', gmailRelevance: 'RELEVANT', threadId: 'first', subject: 'First email', fromAddress: 'sender@example.test', toAddress: 'buyer@example.test', body: 'Email one', sentAt: earlier },
      { organizationId, leadId, channel: 'EMAIL', direction: 'OUTBOUND', status: 'SENT', provider: 'gmail', gmailRelevance: 'RELEVANT', threadId: 'second', body: 'Email two', sentAt: later },
      { organizationId, leadId, channel: 'EMAIL', direction: 'INBOUND', status: 'RECEIVED', provider: 'gmail', gmailRelevance: 'IRRELEVANT', body: 'Hidden Gmail noise' },
    ] });
    await prisma.call.create({ data: { organizationId, leadId, direction: 'OUTBOUND', status: 'COMPLETED', provider: 'exotel',
      fromNumber: '+919812345678', toNumber: lead.phone, durationSeconds: 42,
      recording: { create: { organizationId, status: 'AVAILABLE', providerRecordingUrl: 'https://recordings.exotel.com/fixture.wav' } },
    } });
    await prisma.activity.createMany({ data: [
      { organizationId, leadId, type: 'NOTE', title: 'Follow-up note' },
      { organizationId, leadId, type: 'WHATSAPP', title: 'Mirrored WhatsApp activity', metadata: { providerMessageId: suffix } },
    ] });
  });

  afterAll(async () => {
    if (organizationIds.length) await prisma.organization.deleteMany({ where: { id: { in: organizationIds } } });
    await prisma.$disconnect();
  });

  const getInbox = (query: Record<string, string>, accessToken = token) => request(app).get('/api/v1/communications/inbox')
    .set('Authorization', `Bearer ${accessToken}`).query(query);
  const getHistory = (channel: string, accessToken = token, contactId = leadId) => request(app).get(`/api/v1/communications/lead/${contactId}`)
    .set('Authorization', `Bearer ${accessToken}`).query({ channel });

  it('filters both panes, retains true recency on search, and excludes linked audit copies and Gmail noise', async () => {
    const types = ['WHATSAPP', 'SMS', 'EMAIL', 'CALL', 'ACTIVITY'];
    for (const channel of types) {
      const inbox = await getInbox({ channel });
      expect(inbox.status).toBe(200);
      expect(inbox.body.data).toHaveLength(1);
      const kind = channel === 'ACTIVITY' || channel === 'CALL' ? channel : 'COMMUNICATION';
      expect(inbox.body.data[0]).toMatchObject({ channel, kind, conversationKey: `${channel}:${leadId}`, lead: { id: leadId } });
      const history = await getHistory(channel);
      expect(history.status).toBe(200);
      expect(history.body.data).toHaveLength(types.indexOf(channel) < 3 ? 2 : 1);
      for (const item of history.body.data) expect(item).toMatchObject({ channel, kind, lead: { id: leadId } });
      if (channel === 'CALL') {
        expect(history.body.data[0]).toMatchObject({ direction: 'OUTBOUND', status: 'COMPLETED', durationSeconds: 42, recording: { status: 'AVAILABLE' } });
        expect(history.body.data[0].recording).not.toHaveProperty('providerRecordingUrl');
      }
      if (channel === 'EMAIL') expect(history.body.data[0]).toMatchObject({ subject: 'First email', fromAddress: 'sender@example.test', toAddress: 'buyer@example.test' });
      if (channel === 'ACTIVITY') expect(history.body.data[0].subject).toBe('Follow-up note');
    }
    const all = await getInbox({ channel: 'ALL', search: '9811-223344' });
    expect(all.body.data.map((item: { channel: string }) => item.channel).sort()).toEqual([...types].sort());
    const search = await getInbox({ channel: 'ALL', search: 'orchard' });
    expect(search.body.data).toHaveLength(1);
    expect(search.body.data[0].body).toBe('Latest WhatsApp message');
    expect((await getInbox({ channel: 'UNKNOWN' })).status).toBe(400);
    expect((await getHistory('WHATSAPP', outsideToken)).status).toBe(404);
    expect((await getInbox({}, outsideToken)).body.data).toEqual([]);
  });

  it('returns an empty SMS list and history for a lead with only WhatsApp messages', async () => {
    const lead = await prisma.lead.create({ data: { organizationId, fullName: 'WhatsApp-only fixture', phone: '+919811223355' } });
    await prisma.communication.create({ data: { organizationId, leadId: lead.id, channel: 'WHATSAPP',
      direction: 'INBOUND', status: 'RECEIVED', provider: 'twilio_whatsapp', body: 'Independent WhatsApp history' } });

    const [inbox, sms, whatsapp] = await Promise.all([
      getInbox({ channel: 'SMS', leadId: lead.id }), getHistory('SMS', token, lead.id), getHistory('WHATSAPP', token, lead.id),
    ]);
    expect(inbox.status).toBe(200);
    expect(inbox.body.data).toEqual([]);
    expect(sms.status).toBe(200);
    expect(sms.body.data).toEqual([]);
    expect(whatsapp.status).toBe(200);
    expect(whatsapp.body.data).toMatchObject([{ channel: 'WHATSAPP', body: 'Independent WhatsApp history' }]);
  });

  it('persists unread state and advances the read cursor only to the newest acknowledged inbound message', async () => {
    const lead = await prisma.lead.create({ data: { organizationId, fullName: 'Read Cursor Fixture', phone: '+12025550171' } });
    const createMessage = (createdAt: Date) => prisma.communication.create({
      data: { organizationId, leadId: lead.id, channel: 'SMS', direction: 'INBOUND', status: 'RECEIVED', provider: 'twilio_sms', body: 'Test message', createdAt },
    });
    const first = await createMessage(new Date('2026-12-30T09:00:00Z'));
    const second = await createMessage(new Date('2026-12-30T10:00:00Z'));
    const read = (messageId: string, accessToken = token) => request(app).post('/api/v1/communications/inbox/read')
      .set('Authorization', `Bearer ${accessToken}`).send({ messageId });
    const unread = async () => (await getInbox({ channel: 'SMS', leadId: lead.id })).body.data[0].unreadCount;

    expect(await unread()).toBe(2);
    expect((await read(second.id, outsideToken)).status).toBe(404);
    expect((await read(first.id)).status).toBe(200);
    expect(await unread()).toBe(1);
    expect((await read(second.id)).status).toBe(200);
    expect((await read(first.id)).status).toBe(200);
    expect(await unread()).toBe(0);
  });

  it('lets managers resolve ambiguous Gmail messages against visible threads and exact contacts in their workspace', async () => {
    const [threadLead, contactLead] = await Promise.all([
      prisma.lead.create({ data: { organizationId, fullName: 'Thread Match', phone: '+12025550172', email: 'original@example.test' } }),
      prisma.lead.create({ data: { organizationId, fullName: 'Contact Match', phone: '+12025550173', email: 'alias@example.test' } }),
    ]);
    const threadId = randomUUID();
    await prisma.communication.create({ data: { organizationId, leadId: threadLead.id, channel: 'EMAIL', direction: 'OUTBOUND',
      status: 'SENT', provider: 'gmail', gmailRelevance: 'RELEVANT', threadId, body: 'Original email' } });
    const message = await prisma.communication.create({ data: { organizationId, channel: 'EMAIL', direction: 'INBOUND',
      status: 'RECEIVED', provider: 'gmail', gmailRelevance: 'RELEVANT', threadId, fromAddress: 'ALIAS@example.test',
      body: 'Reply from another address', isAmbiguousMatch: true } });
    const base = `/api/v1/communications/inbox/messages/${message.id}`;
    const candidates = (accessToken: string) => request(app).get(`${base}/candidates`).set('Authorization', `Bearer ${accessToken}`);
    const link = (target: string) => request(app).patch(`${base}/link`).set('Authorization', `Bearer ${token}`).send({ leadId: target });

    expect((await candidates(outsideToken)).status).toBe(404);
    const result = await candidates(token);
    expect(result.status).toBe(200);
    expect(result.body.data).toMatchObject([{ id: contactLead.id }, { id: threadLead.id }]);
    expect((await link(leadId)).status).toBe(400);
    expect((await link(threadLead.id)).status).toBe(200);
    expect((await getHistory('EMAIL', token, threadLead.id)).body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: message.id, isAmbiguousMatch: false }),
    ]));
    expect((await candidates(token)).status).toBe(404);
  });

  it('finds a contact by name, formatted phone, or email under the existing lead permissions', async () => {
    const agentCredentials = { email: `inbox-agent-${suffix}@example.test`, password: 'Inbox-fixture-password' };
    const created = await request(app).post('/api/v1/settings/users').set('Authorization', `Bearer ${token}`)
      .send({ name: 'Assigned Inbox Agent', ...agentCredentials });
    expect(created.status).toBe(201);
    const login = await request(app).post('/api/v1/auth/login').send(agentCredentials);
    expect(login.status).toBe(200);
    const agentToken = login.body.data.accessToken;
    const contact = await prisma.lead.create({ data: { organizationId, ownerId: created.body.data.id,
      fullName: 'Cedar Selection Fixture', phone: '+919811223366', email: 'cedar-selection@example.test' } });
    const search = (value: string, accessToken: string) => request(app).get('/api/v1/leads')
      .set('Authorization', `Bearer ${accessToken}`).query({ search: value });

    for (const accessToken of [token, agentToken]) {
      for (const value of ['cedar selection', '98112-23366', 'CEDAR-SELECTION@example.test']) {
        const result = await search(value, accessToken);
        expect(result.status).toBe(200);
        expect(result.body.data).toMatchObject([{ id: contact.id, owner: { name: 'Assigned Inbox Agent' } }]);
      }
    }
    const outside = await search('cedar selection', outsideToken);
    expect(outside.status).toBe(200);
    expect(outside.body.data).toEqual([]);

    for (const channel of ['whatsapp', 'sms', 'email']) {
      const denied = await request(app).post(`/api/v1/communications/${channel}/send`)
        .set('Authorization', `Bearer ${outsideToken}`).send({
          leadId: contact.id, body: 'Cross-workspace send must fail', ...(channel === 'email' ? { to: contact.email, subject: 'Denied' } : {}),
        });
      expect(denied.status).toBe(404);
    }
  });
});
