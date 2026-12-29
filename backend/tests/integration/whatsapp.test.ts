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
  let priyaLeadId = '';
  const testMessageSid = `SM_TEST_WA_${Date.now()}`;
  const testInboundSid = `SM_TEST_INBOUND_${Date.now()}`;
  const originalAuthToken = env.TWILIO_AUTH_TOKEN;
  const originalWebhookBase = env.WEBHOOK_BASE_URL;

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

    const leadsRes = await request(app)
      .get('/api/v1/leads?search=Priya')
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    priyaLeadId = leadsRes.body.data[0].id;
  });

  afterAll(async () => {
    env.TWILIO_AUTH_TOKEN = originalAuthToken;
    env.WEBHOOK_BASE_URL = originalWebhookBase;

    await prisma.activity.deleteMany({
      where: {
        leadId: priyaLeadId,
        title: { in: ['WhatsApp message sent', 'WhatsApp message received'] },
        createdAt: { gte: new Date(Date.now() - 5 * 60 * 1000) },
      },
    });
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
    await prisma.$disconnect();
  });

  it('POST /api/v1/communications/whatsapp/send should enforce tenant isolation', async () => {
    const res = await request(app)
      .post('/api/v1/communications/whatsapp/send')
      .set('Authorization', `Bearer ${apexManagerToken}`)
      .send({
        leadId: priyaLeadId,
        body: 'Cross-tenant test',
      });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('LEAD_NOT_FOUND');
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
        leadId: priyaLeadId,
        body: 'Automated test WhatsApp message for Demo Residence A',
      });

    expect(res.status).toBe(201);
    expect(res.body.data.providerMessageId).toBe(testMessageSid);
    expect(res.body.data.channel).toBe('WHATSAPP');
    expect(res.body.data.direction).toBe('OUTBOUND');
    expect(spy).toHaveBeenCalledTimes(1);

    const history = await request(app)
      .get(`/api/v1/communications/lead/${priyaLeadId}`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    const activityInbox = await request(app)
      .get('/api/v1/communications/inbox?channel=ACTIVITY&limit=100')
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    const communication = history.body.data.find((item: any) => item.kind === 'COMMUNICATION' && item.providerMessageId === testMessageSid);
    const activity = activityInbox.body.data.find((item: any) => item.kind === 'ACTIVITY' && item.metadata?.providerMessageId === testMessageSid);
    expect(communication).toBeDefined();
    expect(activity?.linkedCommunicationId).toBe(communication.id);
    const visibleConversationItems = history.body.data.filter((item: any) => item.kind !== 'ACTIVITY' || !item.linkedCommunicationId);
    expect(visibleConversationItems.filter((item: any) => item.providerMessageId === testMessageSid)).toHaveLength(1);
    expect(visibleConversationItems.filter((item: any) => item.kind === 'ACTIVITY' && item.linkedCommunicationId === communication.id)).toHaveLength(0);
    spy.mockRestore();
  });

  it('POST /api/v1/webhooks/whatsapp/inbound should reject invalid or missing Twilio signature', async () => {
    const res = await request(app)
      .post('/api/v1/webhooks/whatsapp/inbound')
      .type('form')
      .send({
        MessageSid: testInboundSid,
        From: 'whatsapp:+919876543001',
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
      From: 'whatsapp:+919876543001',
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
    expect(inboundCommunication).toBeDefined();
    const history = await request(app)
      .get(`/api/v1/communications/lead/${inboundCommunication!.leadId}`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    const activityInbox = await request(app)
      .get('/api/v1/communications/inbox?channel=ACTIVITY&limit=100')
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    const inboundActivity = activityInbox.body.data.find((item: any) => item.kind === 'ACTIVITY' && item.metadata?.providerMessageId === testInboundSid);
    expect(inboundActivity?.linkedCommunicationId).toBe(inboundCommunication!.id);
    const visibleConversationItems = history.body.data.filter((item: any) => item.kind !== 'ACTIVITY' || !item.linkedCommunicationId);
    expect(visibleConversationItems.filter((item: any) => item.providerMessageId === testInboundSid)).toHaveLength(1);
    expect(visibleConversationItems.filter((item: any) => item.kind === 'ACTIVITY' && item.linkedCommunicationId === inboundCommunication!.id)).toHaveLength(0);
  });

  it('POST /api/v1/webhooks/whatsapp/status should update delivery status idempotently', async () => {
    const path = '/api/v1/webhooks/whatsapp/status';
    const fullUrl = `${env.WEBHOOK_BASE_URL}${path}`;
    const formPayload = {
      MessageSid: testMessageSid,
      MessageStatus: 'delivered',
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
