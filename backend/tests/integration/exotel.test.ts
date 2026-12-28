import request from 'supertest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { env } from '../../src/config/env';
import { exotelAdapter } from '../../src/integrations/telephony/exotel.adapter';

describe('Exotel voice call APIs and callbacks', () => {
  const app = createApp();
  let horizonAgentToken = '';
  let apexManagerToken = '';
  let leadId = '';
  let originalConsent = false;
  let callId = '';
  const providerCallId = `EXOTEL_TEST_${Date.now()}`;
  const originalValues = {
    apiKey: env.EXOTEL_API_KEY,
    apiToken: env.EXOTEL_API_TOKEN,
    sid: env.EXOTEL_SID,
    callerId: env.EXOTEL_CALLER_ID,
    noticeUrl: env.EXOTEL_RECORDING_NOTICE_URL,
    webhookUsername: env.EXOTEL_WEBHOOK_USERNAME,
    webhookPassword: env.EXOTEL_WEBHOOK_PASSWORD,
    webhookBase: env.WEBHOOK_BASE_URL,
  };

  beforeAll(async () => {
    Object.assign(env, {
      EXOTEL_API_KEY: 'test-exotel-key',
      EXOTEL_API_TOKEN: 'test-exotel-token',
      EXOTEL_SID: 'test-account',
      EXOTEL_CALLER_ID: '09123456789',
      EXOTEL_RECORDING_NOTICE_URL: 'https://test.example/recording-notice.mp3',
      EXOTEL_WEBHOOK_USERNAME: 'webhook-user',
      EXOTEL_WEBHOOK_PASSWORD: 'webhook-password',
      WEBHOOK_BASE_URL: 'https://test-webhook.example.test',
    });

    const [horizonLogin, apexLogin] = await Promise.all([
      request(app).post('/api/v1/auth/login').send({ email: 'agent.a@horizon.test', password: 'Password@123' }),
      request(app).post('/api/v1/auth/login').send({ email: 'manager@apex.test', password: 'Password@123' }),
    ]);
    horizonAgentToken = horizonLogin.body.data.accessToken;
    apexManagerToken = apexLogin.body.data.accessToken;

    const horizon = await prisma.organization.findUniqueOrThrow({ where: { slug: 'horizon-estates' } });
    const lead = await prisma.lead.findFirstOrThrow({ where: { organizationId: horizon.id } });
    leadId = lead.id;
    originalConsent = lead.consentCallRecording;
    await prisma.lead.update({ where: { id: leadId }, data: { consentCallRecording: true } });
  }, 30_000);

  afterAll(async () => {
    if (callId) await prisma.call.deleteMany({ where: { id: callId } });
    await prisma.webhookEvent.deleteMany({ where: { externalEventId: { contains: providerCallId } } });
    if (leadId) await prisma.lead.update({ where: { id: leadId }, data: { consentCallRecording: originalConsent } });
    Object.assign(env, {
      EXOTEL_API_KEY: originalValues.apiKey,
      EXOTEL_API_TOKEN: originalValues.apiToken,
      EXOTEL_SID: originalValues.sid,
      EXOTEL_CALLER_ID: originalValues.callerId,
      EXOTEL_RECORDING_NOTICE_URL: originalValues.noticeUrl,
      EXOTEL_WEBHOOK_USERNAME: originalValues.webhookUsername,
      EXOTEL_WEBHOOK_PASSWORD: originalValues.webhookPassword,
      WEBHOOK_BASE_URL: originalValues.webhookBase,
    });
  }, 30_000);

  it('enforces tenant isolation on outbound calls', async () => {
    const response = await request(app)
      .post('/api/v1/calls')
      .set('Authorization', `Bearer ${apexManagerToken}`)
      .send({ leadId, record: false });

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('LEAD_NOT_FOUND');
  });

  it('requires recording consent before initiating a recorded call', async () => {
    await prisma.lead.update({ where: { id: leadId }, data: { consentCallRecording: false } });
    const response = await request(app)
      .post('/api/v1/calls')
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({ leadId, record: true });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('CALL_RECORDING_CONSENT_REQUIRED');
    await prisma.lead.update({ where: { id: leadId }, data: { consentCallRecording: true } });
  });

  it('persists an outbound call and recording consent metadata', async () => {
    const spy = jest.spyOn(exotelAdapter, 'connectCall').mockResolvedValueOnce({
      providerCallId,
      rawStatus: 'in-progress',
      startedAt: new Date(),
    });

    const response = await request(app)
      .post('/api/v1/calls')
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({ leadId, record: true });

    expect(response.status).toBe(201);
    callId = response.body.data.id;
    expect(response.body.data.providerCallId).toBe(providerCallId);
    expect(response.body.data.recording).toMatchObject({ consentObtained: true, noticePlayed: true, status: 'PENDING' });
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ record: true, recordingNoticeUrl: originalValues.noticeUrl ?? expect.any(String) }));
    spy.mockRestore();
  });

  it('authenticates, persists, and deduplicates Exotel callbacks', async () => {
    const payload = {
      CallSid: providerCallId,
      EventType: 'terminal',
      Status: 'completed',
      ConversationDuration: '42',
      DateUpdated: '2026-12-28 14:00:00',
      RecordingUrl: 'https://s3-ap-southeast-1.amazonaws.com/recordings/test.mp3',
    };
    const auth = `Basic ${Buffer.from('webhook-user:webhook-password').toString('base64')}`;
    const first = await request(app).post('/api/v1/webhooks/exotel/status').set('Authorization', auth).send(payload);
    expect(first.status).toBe(200);
    expect(first.body.data.duplicate).toBe(false);

    const replay = await request(app).post('/api/v1/webhooks/exotel/status').set('Authorization', auth).send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.data.duplicate).toBe(true);

    const saved = await prisma.call.findUniqueOrThrow({ where: { id: callId }, include: { recording: true } });
    expect(saved.status).toBe('COMPLETED');
    expect(saved.durationSeconds).toBe(42);
    expect(saved.recording?.status).toBe('AVAILABLE');
  });

  it('rejects unauthenticated Exotel callbacks', async () => {
    const response = await request(app).post('/api/v1/webhooks/exotel/status').send({ CallSid: 'unauthorized' });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('INVALID_WEBHOOK_AUTH');
  });
});
