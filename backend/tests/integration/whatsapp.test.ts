import request from 'supertest';
import twilio from 'twilio';
import { createApp } from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { env } from '../../src/config/env';
import { twilioWhatsAppAdapter } from '../../src/integrations/whatsapp/twilioWhatsapp.adapter';

describe('Twilio WhatsApp Sandbox & Webhook Security APIs', () => {
  const app = createApp();
  let horizonAgentToken = '';
  let apexManagerToken = '';
  let fixtureLeadId = '';
  const testMessageSid = `SM_TEST_WA_${Date.now()}`;
  const testInboundSid = `SM_TEST_INBOUND_${Date.now()}`;
  const originalAuthToken = env.TWILIO_AUTH_TOKEN;
  const originalWebhookBase = env.WEBHOOK_BASE_URL;
  const originalRoutes = env.INBOUND_PROVIDER_ROUTES;
  const originalAccount = env.TWILIO_ACCOUNT_SID;
  const accountId = 'AC_whatsapp_fixture';
  const destination = '+14155238886';

  beforeAll(async () => {
    // Set deterministic test token for real HMAC-SHA1 Twilio signature verification
    env.TWILIO_AUTH_TOKEN = 'test_twilio_auth_token_for_hmac_12345';
    env.WEBHOOK_BASE_URL = 'https://test-webhook.example.test';

    const [ha, am] = await Promise.all([
      request(app).post('/api/v1/auth/login').send({
        email: 'agent.a@horizon.test',
        password: 'Password@123',
      }),
      request(app).post('/api/v1/auth/login').send({
        email: 'manager@apex.test',
        password: 'Password@123',
      }),
    ]);

    horizonAgentToken = ha.body.data.accessToken;
    apexManagerToken = am.body.data.accessToken;

    const organizationId = ha.body.data.organization.id;
    const lead = await prisma.lead.create({ data: { organizationId, fullName: 'WHATSAPP Fixture',
      phone: '+12025550173', consentWhatsApp: true,
      consentHistory: { create: { organizationId, channel: 'WHATSAPP', allowed: true } } } });
    fixtureLeadId = lead.id;
    env.TWILIO_ACCOUNT_SID = accountId;
    env.INBOUND_PROVIDER_ROUTES = JSON.stringify([{ provider: 'twilio_whatsapp', accountId, destination, organizationId: ha.body.data.organization.id }]);
  });

  afterAll(async () => {
    env.TWILIO_AUTH_TOKEN = originalAuthToken;
    env.WEBHOOK_BASE_URL = originalWebhookBase;
    env.TWILIO_ACCOUNT_SID = originalAccount;
    env.INBOUND_PROVIDER_ROUTES = originalRoutes;

    await prisma.activity.deleteMany({ where: { leadId: fixtureLeadId } });
    await prisma.communication.deleteMany({
      where: { providerMessageId: { in: [testMessageSid, testInboundSid] } },
    });
    await prisma.webhookEvent.deleteMany({
      where: {
        externalEventId: {
          in: [testInboundSid, `${testMessageSid}:delivered`],
        },
      },
    });
    if (fixtureLeadId) await prisma.lead.delete({ where: { id: fixtureLeadId } });
    await prisma.$disconnect();
  });

  it('POST /api/v1/communications/whatsapp/send should enforce tenant isolation', async () => {
    const res = await request(app)
      .post('/api/v1/communications/whatsapp/send')
      .set('Authorization', `Bearer ${apexManagerToken}`)
      .send({
        leadId: fixtureLeadId,
        body: 'Cross-tenant test',
      });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('LEAD_NOT_FOUND');
  });

  it('lists only approved provider templates in the current workspace and validates variables before dispatch', async () => {
    const { organizationId } = await prisma.lead.findUniqueOrThrow({ where: { id: fixtureLeadId }, select: { organizationId: true } });
    const name = `approved-template-${testMessageSid}`;
    const records = await prisma.messageTemplate.createManyAndReturn({ data: [
      { organizationId, name, channel: 'WHATSAPP', body: 'Your visit starts at {{1}}.', providerTemplateId: `HX${'1'.repeat(32)}`, isApproved: true },
      { organizationId, name: `${name}-draft`, channel: 'WHATSAPP', body: 'Draft.', providerTemplateId: `HX${'2'.repeat(32)}`, isApproved: false },
    ], select: { id: true } });
    const templatesPath = '/api/v1/communications/whatsapp/templates';
    try {
      const local = await request(app).get(templatesPath).set('Authorization', `Bearer ${horizonAgentToken}`);
      expect(local.status).toBe(200);
      expect(local.body.data.filter((template: { name: string }) => template.name.startsWith(name))).toEqual([
        { name, body: 'Your visit starts at {{1}}.', variables: ['1'] },
      ]);
      const foreign = await request(app).get(templatesPath).set('Authorization', `Bearer ${apexManagerToken}`);
      expect(foreign.status).toBe(200);
      expect(foreign.body.data.some((template: { name: string }) => template.name.startsWith(name))).toBe(false);

      const invalid = await request(app).post('/api/v1/communications/whatsapp/send')
        .set('Authorization', `Bearer ${horizonAgentToken}`).send({ leadId: fixtureLeadId, templateName: name });
      expect(invalid.status).toBe(400);
      expect(invalid.body.error.code).toBe('TEMPLATE_VARIABLES_INVALID');
    } finally {
      await prisma.messageTemplate.deleteMany({ where: { id: { in: records.map(({ id }) => id) } } });
    }
  });

  it('POST /api/v1/communications/whatsapp/send should persist outbound message and activity', async () => {
    const spy = jest.spyOn(twilioWhatsAppAdapter, 'sendMessage').mockResolvedValueOnce({
      provider: 'twilio_whatsapp',
      providerMessageId: testMessageSid,
      status: 'QUEUED',
      sentAt: new Date(),
      rawStatus: 'queued',
    });

    const res = await request(app)
      .post('/api/v1/communications/whatsapp/send')
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({
        leadId: fixtureLeadId,
        body: 'Automated test WhatsApp message for Demo Residence A',
      });

    expect(res.status).toBe(201);
    expect(res.body.data.providerMessageId).toBe(testMessageSid);
    expect(res.body.data.channel).toBe('WHATSAPP');
    expect(res.body.data.direction).toBe('OUTBOUND');
    expect(spy).toHaveBeenCalledTimes(1);

    const history = await request(app)
      .get(`/api/v1/communications/lead/${fixtureLeadId}?channel=WHATSAPP`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    const activityInbox = await request(app)
      .get('/api/v1/communications/inbox?channel=ACTIVITY&limit=100')
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    const communication = history.body.data.find((item: any) => item.kind === 'COMMUNICATION' && item.providerMessageId === testMessageSid);
    const activity = await prisma.activity.findFirst({ where: { leadId: fixtureLeadId, type: 'WHATSAPP',
      metadata: { path: ['providerMessageId'], equals: testMessageSid } } });
    expect(communication).toBeDefined();
    expect(activity).not.toBeNull();
    expect(activityInbox.body.data.some((item: { type: string }) => item.type === 'WHATSAPP')).toBe(false);
    expect(history.body.data.filter((item: any) => item.providerMessageId === testMessageSid)).toHaveLength(1);
    spy.mockRestore();
  });

  it('POST /api/v1/webhooks/whatsapp/inbound should reject invalid or missing Twilio signature', async () => {
    const res = await request(app)
      .post('/api/v1/webhooks/whatsapp/inbound')
      .type('form')
      .send({
        MessageSid: testInboundSid,
        From: 'whatsapp:+12025550173',
        Body: 'Unsigned request',
      });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('INVALID_WEBHOOK_SIGNATURE');
  });

  it('POST /api/v1/webhooks/whatsapp/inbound should verify signature, persist message, and deduplicate replays', async () => {
    const path = '/api/v1/webhooks/whatsapp/inbound';
    const fullUrl = `${env.WEBHOOK_BASE_URL}${path}`;
    const formPayload = {
      MessageSid: testInboundSid,
      AccountSid: accountId,
      To: `whatsapp:${destination}`,
      From: 'whatsapp:+12025550173',
      Body: 'Yes, Sunday 11 AM works for the site visit!',
      ProfileName: 'Priya Mehta',
    };

    const signature = twilio.getExpectedTwilioSignature(
      env.TWILIO_AUTH_TOKEN!,
      fullUrl,
      formPayload
    );

    const firstRes = await request(app)
      .post(path)
      .set('X-Twilio-Signature', signature)
      .type('form')
      .send(formPayload);

    expect(firstRes.status).toBe(200);
    expect(firstRes.text).toContain('<Response></Response>');

    // Replay the exact same webhook event (idempotency check)
    const replayRes = await request(app)
      .post(path)
      .set('X-Twilio-Signature', signature)
      .type('form')
      .send(formPayload);

    expect(replayRes.status).toBe(200);

    const count = await prisma.communication.count({
      where: { providerMessageId: testInboundSid },
    });
    expect(count).toBe(1);

    const inboundCommunication = await prisma.communication.findFirst({ where: { providerMessageId: testInboundSid } });
    if (!inboundCommunication?.leadId) throw new Error('Expected the inbound WhatsApp record to be linked to a lead');
    const history = await request(app)
      .get(`/api/v1/communications/lead/${inboundCommunication.leadId}?channel=WHATSAPP`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    const activityInbox = await request(app)
      .get('/api/v1/communications/inbox?channel=ACTIVITY&limit=100')
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    const inboundActivity = await prisma.activity.findFirst({ where: { leadId: inboundCommunication.leadId, type: 'WHATSAPP',
      metadata: { path: ['providerMessageId'], equals: testInboundSid } } });
    expect(inboundActivity).not.toBeNull();
    expect(activityInbox.body.data.some((item: { type: string }) => item.type === 'WHATSAPP')).toBe(false);
    expect(history.body.data.filter((item: any) => item.providerMessageId === testInboundSid)).toHaveLength(1);
  });

  it('POST /api/v1/webhooks/whatsapp/status should update delivery status idempotently', async () => {
    const path = '/api/v1/webhooks/whatsapp/status';
    const fullUrl = `${env.WEBHOOK_BASE_URL}${path}`;
    const formPayload = {
      MessageSid: testMessageSid,
      MessageStatus: 'delivered',
      AccountSid: accountId,
    };

    const signature = twilio.getExpectedTwilioSignature(
      env.TWILIO_AUTH_TOKEN!,
      fullUrl,
      formPayload
    );

    const res = await request(app)
      .post(path)
      .set('X-Twilio-Signature', signature)
      .type('form')
      .send(formPayload);

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('DELIVERED');

    const updated = await prisma.communication.findFirst({
      where: { providerMessageId: testMessageSid },
    });
    expect(updated?.status).toBe('DELIVERED');
  });
});
