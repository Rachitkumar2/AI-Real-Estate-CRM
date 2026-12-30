import { randomUUID } from 'node:crypto';
import request from 'supertest';
import twilio from 'twilio';
import { createApp } from '../../src/app';
import { env } from '../../src/config/env';
import { prisma } from '../../src/config/prisma';

describe.each(['whatsapp', 'sms'] as const)('Verified %s inbound routing', (channel) => {
  const accountId = 'AC_inbound_fixture';
  const token = 'synthetic-webhook-signing-key';
  const base = 'https://inbound-fixture.example.test';
  const provider = `twilio_${channel}`;
  const destination = '+12025550160';
  const path = `/api/v1/webhooks/${channel}/inbound`;
  const prefix = `INBOUND_TEST_${randomUUID()}`;
  const scopedPhone = '+12025550161';
  const newPhone = '+12025550162';
  const ambiguousPhone = '+12025550163';
  const original = {
    TWILIO_AUTH_TOKEN: env.TWILIO_AUTH_TOKEN, TWILIO_ACCOUNT_SID: env.TWILIO_ACCOUNT_SID,
    WEBHOOK_BASE_URL: env.WEBHOOK_BASE_URL, INBOUND_PROVIDER_ROUTES: env.INBOUND_PROVIDER_ROUTES,
  };
  const app = createApp();
  const orgIds: string[] = [];
  const accessTokens: string[] = [];
  let localLead: string;
  let foreignLead: string;
  const address = (phone: string) => channel === 'whatsapp' ? `whatsapp:${phone}` : phone;
  const mapping = (organizationId: string) => ({ provider, accountId, destination, organizationId });
  const send = (label: string, fields: Record<string, string> = {}) => {
    const payload = { MessageSid: `${prefix}_${label}`, AccountSid: accountId,
      From: address(scopedPhone), To: address(destination), Body: 'Synthetic inbound message', ...fields };
    const signature = twilio.getExpectedTwilioSignature(token, `${base}${path}`, payload);
    return request(app).post(path).set('X-Twilio-Signature', signature).type('form').send(payload);
  };

  beforeAll(async () => {
    Object.assign(env, { TWILIO_AUTH_TOKEN: token, TWILIO_ACCOUNT_SID: accountId, WEBHOOK_BASE_URL: base });
    for (const side of ['target', 'other']) {
      const workspace = await request(app).post('/api/v1/auth/register').send({
        organizationName: `Inbound fixture ${side} ${prefix.slice(-8)}`, name: 'Inbound Fixture Manager',
        email: `${prefix}-${side}@example.test`.toLowerCase(), password: 'Inbound-fixture-password',
      });
      expect(workspace.status).toBe(201);
      orgIds.push(workspace.body.data.organization.id);
      accessTokens.push(workspace.body.data.accessToken);
    }
    const lead = (organizationId: string, phone: string) => prisma.lead.create({ data: { organizationId, phone, fullName: 'Inbound fixture' } });
    localLead = (await lead(orgIds[0], scopedPhone)).id;
    foreignLead = (await lead(orgIds[1], scopedPhone)).id;
    await lead(orgIds[1], newPhone);
    await lead(orgIds[0], ambiguousPhone);
    await lead(orgIds[0], ambiguousPhone);
  });

  beforeEach(() => { env.INBOUND_PROVIDER_ROUTES = JSON.stringify([mapping(orgIds[0])]); });

  afterAll(async () => {
    Object.assign(env, original);
    await prisma.webhookEvent.deleteMany({ where: { externalEventId: { startsWith: prefix } } });
    await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
    await prisma.$disconnect();
  });

  it('uses the receiving route even when a newer lead in another workspace has the same phone, and handles concurrent replay', async () => {
    const results = await Promise.all([send('replay'), send('replay')]);
    expect(results.map((result) => result.status)).toEqual([200, 200]);
    const messages = await prisma.communication.findMany({ where: { providerMessageId: `${prefix}_replay` } });
    expect(messages).toEqual([expect.objectContaining({ organizationId: orgIds[0], leadId: localLead })]);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: foreignLead } })).lastContactAt).toBeNull();
    expect(await prisma.webhookEvent.count({ where: { externalEventId: `${prefix}_replay`, organizationId: orgIds[0] } })).toBe(1);
  });

  it('creates a new lead only inside a verified workspace when the sender is unknown there', async () => {
    expect((await send('unknown_sender', { From: address(newPhone) })).status).toBe(200);
    const record = await prisma.communication.findFirstOrThrow({ where: { providerMessageId: `${prefix}_unknown_sender` }, include: { lead: true } });
    expect(record).toMatchObject({ organizationId: orgIds[0], lead: { organizationId: orgIds[0], phone: newPhone } });
    expect(await prisma.lead.count({ where: { organizationId: orgIds[1], phone: newPhone } })).toBe(1);
  });

  it('quarantines unverified attribution and keeps verified ambiguous contacts unlinked for manager review', async () => {
    expect((await send('unknown_destination', { To: address('+12025550166') })).status).toBe(200);
    expect((await send('wrong_account', { AccountSid: 'AC_other_fixture' })).status).toBe(200);
    expect((await send('missing_destination', { To: '' })).status).toBe(200);
    expect((await send('national_destination', { To: address(destination.slice(1)) })).status).toBe(200);
    expect((await send('ambiguous_lead', { From: address(ambiguousPhone) })).status).toBe(200);
    env.INBOUND_PROVIDER_ROUTES = JSON.stringify([mapping(orgIds[0]), mapping(orgIds[1])]);
    expect((await send('ambiguous_route')).status).toBe(200);
    expect((await send('ambiguous_route')).status).toBe(200);
    env.INBOUND_PROVIDER_ROUTES = undefined;
    expect((await send('unconfigured')).status).toBe(200);
    const reasons = {
      unknown_destination: 'UNMAPPED_PROVIDER_DESTINATION', wrong_account: 'UNVERIFIED_PROVIDER_ACCOUNT',
      missing_destination: 'INVALID_ENDPOINT_NUMBER', national_destination: 'INVALID_ENDPOINT_NUMBER', ambiguous_lead: 'AMBIGUOUS_WORKSPACE_LEAD',
      ambiguous_route: 'AMBIGUOUS_PROVIDER_ROUTE', unconfigured: 'UNMAPPED_PROVIDER_DESTINATION',
    };
    const ids = Object.keys(reasons).map((label) => `${prefix}_${label}`);
    const messages = await prisma.communication.findMany({ where: { providerMessageId: { in: ids } } });
    expect(messages).toEqual([expect.objectContaining({ providerMessageId: `${prefix}_ambiguous_lead`,
      organizationId: orgIds[0], leadId: null, isAmbiguousMatch: true })]);
    const ignored = await prisma.webhookEvent.findMany({ where: { externalEventId: { in: ids } } });
    expect(ignored).toHaveLength(ids.length);
    for (const [label, reason] of Object.entries(reasons)) {
      expect(ignored.find((event) => event.externalEventId === `${prefix}_${label}`)).toMatchObject({
        status: 'IGNORED', errorMessage: reason, organizationId: null, payload: {},
      });
    }
    const candidate = await prisma.lead.findFirstOrThrow({ where: { organizationId: orgIds[0], phone: ambiguousPhone } });
    const endpoint = `/api/v1/communications/inbox/messages/${messages[0].id}/link`;
    expect((await request(app).patch(endpoint).set('Authorization', `Bearer ${accessTokens[1]}`).send({ leadId: foreignLead })).status).toBe(404);
    expect((await request(app).patch(endpoint).set('Authorization', `Bearer ${accessTokens[0]}`).send({ leadId: candidate.id })).status).toBe(200);
    expect(await prisma.communication.findUnique({ where: { id: messages[0].id } })).toMatchObject({ leadId: candidate.id, isAmbiguousMatch: false });
  });

  it('does not update any workspace when a delivery receipt matches multiple outbound records', async () => {
    const messageSid = `${prefix}_ambiguous_receipt`;
    await prisma.communication.createMany({ data: orgIds.map((organizationId, index) => ({
      organizationId, leadId: index === 0 ? localLead : foreignLead, provider, providerMessageId: messageSid,
      direction: 'OUTBOUND', status: 'QUEUED', channel: channel === 'whatsapp' ? 'WHATSAPP' : 'SMS', body: 'Outbound fixture',
    })) });
    const payload = { MessageSid: messageSid, AccountSid: accountId, MessageStatus: 'delivered' };
    const statusPath = `/api/v1/webhooks/${channel}/status`;
    const signature = twilio.getExpectedTwilioSignature(token, `${base}${statusPath}`, payload);
    const result = await request(app).post(statusPath).set('X-Twilio-Signature', signature).type('form').send(payload);
    expect(result.status).toBe(200);
    expect(await prisma.communication.count({ where: { providerMessageId: messageSid, status: 'QUEUED' } })).toBe(2);
    expect(await prisma.webhookEvent.findFirstOrThrow({ where: { externalEventId: `${messageSid}:delivered` } })).toMatchObject({
      status: 'IGNORED', organizationId: null, errorMessage: 'AMBIGUOUS_PROVIDER_MESSAGE',
    });
  });

  if (channel === 'whatsapp') it('acknowledges an unmapped Sandbox message and exposes only fresh routed messages in both CRM views', async () => {
    const sandbox = '+14155238886';
    const fields = { To: address(sandbox), From: 'whatsapp:+1 (202) 555-0161' };
    env.INBOUND_PROVIDER_ROUTES = undefined;
    const ignoredId = `${prefix}_sandbox_unmapped`;
    expect((await send('sandbox_unmapped', fields)).status).toBe(200);
    expect(await prisma.webhookEvent.findFirstOrThrow({ where: { externalEventId: ignoredId } })).toMatchObject({
      status: 'IGNORED', errorMessage: 'UNMAPPED_PROVIDER_DESTINATION', organizationId: null, payload: {},
    });
    expect(await prisma.communication.count({ where: { providerMessageId: ignoredId } })).toBe(0);

    env.INBOUND_PROVIDER_ROUTES = JSON.stringify([{ ...mapping(orgIds[0]), destination: sandbox }]);
    expect((await send('sandbox_unmapped', fields)).status).toBe(200);
    expect(await prisma.communication.count({ where: { providerMessageId: ignoredId } })).toBe(0);
    expect((await send('sandbox_routed', fields)).status).toBe(200);
    expect((await send('sandbox_routed', fields)).status).toBe(200);

    const messageSid = `${prefix}_sandbox_routed`;
    const [message] = await prisma.communication.findMany({ where: { providerMessageId: messageSid } });
    expect(message).toMatchObject({ leadId: localLead, organizationId: orgIds[0], direction: 'INBOUND',
      status: 'RECEIVED', channel: 'WHATSAPP', fromAddress: scopedPhone, toAddress: sandbox });
    expect(await prisma.communication.count({ where: { providerMessageId: messageSid } })).toBe(1);
    const auth = `Bearer ${accessTokens[0]}`;
    const [history, inbox, timeline, crossTenant] = await Promise.all([
      request(app).get(`/api/v1/communications/lead/${localLead}?channel=WHATSAPP`).set('Authorization', auth),
      request(app).get(`/api/v1/communications/inbox?channel=WHATSAPP&leadId=${localLead}`).set('Authorization', auth),
      request(app).get(`/api/v1/leads/${localLead}/timeline`).set('Authorization', auth),
      request(app).get(`/api/v1/communications/lead/${localLead}?channel=WHATSAPP`).set('Authorization', `Bearer ${accessTokens[1]}`),
    ]);
    expect(history.status).toBe(200);
    expect(history.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: message.id, direction: 'INBOUND' })]));
    expect(inbox.status).toBe(200);
    expect(inbox.body.data).toEqual([expect.objectContaining({ conversationKey: `WHATSAPP:${localLead}`, direction: 'INBOUND' })]);
    expect(inbox.body.data[0].unreadCount).toBeGreaterThan(0);
    const latestInbound = history.body.data.filter((item: { direction: string }) => item.direction === 'INBOUND').at(-1);
    expect((await request(app).post('/api/v1/communications/inbox/read').set('Authorization', auth).send({ messageId: latestInbound.id })).status).toBe(200);
    const readInbox = await request(app).get(`/api/v1/communications/inbox?channel=WHATSAPP&leadId=${localLead}`).set('Authorization', auth);
    expect(readInbox.body.data[0].unreadCount).toBe(0);
    expect(timeline.status).toBe(200);
    expect(timeline.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'COMMUNICATION', data: expect.objectContaining({ id: message.id, direction: 'INBOUND' }) }),
    ]));
    expect(crossTenant.status).toBe(404);
  });
});
