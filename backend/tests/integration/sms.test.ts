import request from 'supertest';
import twilio from 'twilio';
import { createApp } from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { env } from '../../src/config/env';
import { twilioSmsAdapter } from '../../src/integrations/sms/twilioSms.adapter';

describe('Twilio SMS & Webhook Security APIs', () => {
  const app = createApp();
  let horizonAgentToken = '';
  let apexManagerToken = '';
  let fixtureLeadId = '';
  const testSmsSid = `SM_TEST_SMS_${Date.now()}`;
  const testInboundSmsSid = `SM_TEST_SMS_IN_${Date.now()}`;
  const originalAuthToken = env.TWILIO_AUTH_TOKEN;
  const originalWebhookBase = env.WEBHOOK_BASE_URL;
  const originalRoutes = env.INBOUND_PROVIDER_ROUTES;
  const originalAccount = env.TWILIO_ACCOUNT_SID;
  const accountId = 'AC_sms_fixture';
  const destination = '+12025550120';

  beforeAll(async () => {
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
    const lead = await prisma.lead.create({ data: { organizationId, fullName: 'SMS Fixture',
      phone: '+12025550174', consentSms: true,
      consentHistory: { create: { organizationId, channel: 'SMS', allowed: true } } } });
    fixtureLeadId = lead.id;
    env.TWILIO_ACCOUNT_SID = accountId;
    env.INBOUND_PROVIDER_ROUTES = JSON.stringify([{ provider: 'twilio_sms', accountId, destination, organizationId: ha.body.data.organization.id }]);
  });

  afterAll(async () => {
    env.TWILIO_AUTH_TOKEN = originalAuthToken;
    env.WEBHOOK_BASE_URL = originalWebhookBase;
    env.TWILIO_ACCOUNT_SID = originalAccount;
    env.INBOUND_PROVIDER_ROUTES = originalRoutes;

    await prisma.activity.deleteMany({ where: { leadId: fixtureLeadId } });
    await prisma.communication.deleteMany({
      where: { providerMessageId: { in: [testSmsSid, testInboundSmsSid] } },
    });
    await prisma.webhookEvent.deleteMany({
      where: {
        externalEventId: {
          in: [testInboundSmsSid, `${testSmsSid}:delivered`],
        },
      },
    });
    if (fixtureLeadId) await prisma.lead.delete({ where: { id: fixtureLeadId } });
    await prisma.$disconnect();
  });

  it('POST /api/v1/communications/sms/send should enforce tenant isolation', async () => {
    const res = await request(app)
      .post('/api/v1/communications/sms/send')
      .set('Authorization', `Bearer ${apexManagerToken}`)
      .send({
        leadId: fixtureLeadId,
        body: 'Cross-tenant SMS test',
      });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('LEAD_NOT_FOUND');
  });

  it('POST /api/v1/communications/sms/send should persist outbound SMS and activity', async () => {
    const spy = jest.spyOn(twilioSmsAdapter, 'sendMessage').mockResolvedValueOnce({
      provider: 'twilio_sms',
      providerMessageId: testSmsSid,
      status: 'QUEUED',
      sentAt: new Date(),
      rawStatus: 'queued',
    });

    const res = await request(app)
      .post('/api/v1/communications/sms/send')
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({
        leadId: fixtureLeadId,
        body: 'Reminder: Your site visit at Demo Residence A is tomorrow at 11 AM.',
      });

    expect(res.status).toBe(201);
    expect(res.body.data.providerMessageId).toBe(testSmsSid);
    expect(res.body.data.channel).toBe('SMS');
    expect(res.body.data.direction).toBe('OUTBOUND');
    spy.mockRestore();
  });

  it('POST /api/v1/webhooks/sms/inbound should reject invalid signature and deduplicate valid replays', async () => {
    const badRes = await request(app)
      .post('/api/v1/webhooks/sms/inbound')
      .type('form')
      .send({
        MessageSid: testInboundSmsSid,
        From: '+12025550174',
        Body: 'Unsigned SMS',
      });
    expect(badRes.status).toBe(403);

    const path = '/api/v1/webhooks/sms/inbound';
    const fullUrl = `${env.WEBHOOK_BASE_URL}${path}`;
    const formPayload = {
      MessageSid: testInboundSmsSid,
      AccountSid: accountId,
      To: destination,
      From: '+12025550174',
      Body: 'Please share the brochure link via SMS',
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

    const replayRes = await request(app)
      .post(path)
      .set('X-Twilio-Signature', signature)
      .type('form')
      .send(formPayload);
    expect(replayRes.status).toBe(200);

    const count = await prisma.communication.count({
      where: { providerMessageId: testInboundSmsSid },
    });
    expect(count).toBe(1);
  });

  it('POST /api/v1/webhooks/sms/status should update SMS delivery status idempotently', async () => {
    const path = '/api/v1/webhooks/sms/status';
    const fullUrl = `${env.WEBHOOK_BASE_URL}${path}`;
    const formPayload = {
      MessageSid: testSmsSid,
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
      where: { providerMessageId: testSmsSid },
    });
    expect(updated?.status).toBe('DELIVERED');
  });
});
