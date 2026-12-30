import request from 'supertest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { env } from '../../src/config/env';

describe('Exotel voice call APIs and callbacks', () => {
  const app = createApp();
  let horizonAgentToken = '';
  let apexManagerToken = '';
  let leadId = '';
  let callId = '';
  let horizonId = '';
  let apexId = '';
  const fixtureLeads: string[] = [];
  const providerCallId = `EXOTEL_TEST_${Date.now()}`;
  const auth = `Basic ${Buffer.from('webhook-user:webhook-password').toString('base64')}`;
  const inboundNumber = '+12025550170';
  const callerNumber = '+12025550171';
  const route = (organizationId: string) => ({ provider: 'exotel', accountId: 'test-account', destination: inboundNumber, organizationId });
  const originalValues = {
    apiKey: env.EXOTEL_API_KEY,
    apiToken: env.EXOTEL_API_TOKEN,
    sid: env.EXOTEL_SID,
    callerId: env.EXOTEL_CALLER_ID,
    noticeUrl: env.EXOTEL_RECORDING_NOTICE_URL,
    webhookUsername: env.EXOTEL_WEBHOOK_USERNAME,
    webhookPassword: env.EXOTEL_WEBHOOK_PASSWORD,
    webhookBase: env.WEBHOOK_BASE_URL,
    inboundRoutes: env.INBOUND_PROVIDER_ROUTES,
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
    horizonId = horizon.id;
    apexId = (await prisma.organization.findUniqueOrThrow({ where: { slug: 'apex-realty' } })).id;
    const lead = await prisma.lead.create({ data: { organizationId: horizonId, fullName: 'Outbound Call Fixture',
      phone: '+12025550176', consentCall: true, consentCallRecording: true,
      consentHistory: { create: { organizationId: horizonId, channel: 'CALL', allowed: true } } } });
    leadId = lead.id;
    fixtureLeads.push(leadId);
  }, 30_000);

  afterAll(async () => {
    if (callId) await prisma.call.deleteMany({ where: { id: callId } });
    if (fixtureLeads.length) {
      await prisma.call.deleteMany({ where: { leadId: { in: fixtureLeads } } });
      await prisma.lead.deleteMany({ where: { id: { in: fixtureLeads } } });
    }
    await prisma.webhookEvent.deleteMany({ where: { externalEventId: { contains: providerCallId } } });
    Object.assign(env, {
      EXOTEL_API_KEY: originalValues.apiKey,
      EXOTEL_API_TOKEN: originalValues.apiToken,
      EXOTEL_SID: originalValues.sid,
      EXOTEL_CALLER_ID: originalValues.callerId,
      EXOTEL_RECORDING_NOTICE_URL: originalValues.noticeUrl,
      EXOTEL_WEBHOOK_USERNAME: originalValues.webhookUsername,
      EXOTEL_WEBHOOK_PASSWORD: originalValues.webhookPassword,
      WEBHOOK_BASE_URL: originalValues.webhookBase,
      INBOUND_PROVIDER_ROUTES: originalValues.inboundRoutes,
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
    const spy = jest.spyOn(global, 'fetch').mockResolvedValueOnce(Response.json({
      Call: { Sid: providerCallId, Status: 'in-progress' },
    }));

    const response = await request(app)
      .post('/api/v1/calls')
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({ leadId, record: true });

    expect(response.status).toBe(201);
    callId = response.body.data.id;
    expect(response.body.data.providerCallId).toBe(providerCallId);
    expect(response.body.data.recording).toMatchObject({ consentObtained: true, noticePlayed: false, status: 'PENDING' });
    expect(spy).toHaveBeenCalledTimes(1);
    const [url, options] = spy.mock.calls[0];
    expect(new URL(String(url)).pathname).toBe('/v1/Accounts/test-account/Calls/connect.json');
    const form = new URLSearchParams(String(options?.body));
    expect(form.get('StatusCallbackEvents')).toBeNull();
    expect(form.get('StatusCallbackEvents[0]')).toBe('terminal');
    expect(form.get('StatusCallbackEvents[1]')).toBe('answered');
    expect(form.get('StatusCallback')).toBe(`https://test-webhook.example.test/api/${env.API_VERSION}/webhooks/exotel/status`);
    expect(form.get('From')).toMatch(/^\+/);
    expect(form.get('To')).toBe('+12025550176');
    expect(form.get('Record')).toBe('true');
    expect(form.get('StartPlaybackValueNew')).toBe(env.EXOTEL_RECORDING_NOTICE_URL);
    spy.mockRestore();
  });

  it('reports a rejected call with a safe diagnosis and does not retry it', async () => {
    const spy = jest.spyOn(global, 'fetch').mockResolvedValueOnce(Response.json({
      RestException: { Status: 403, Message: 'Insufficient balance for provider-private-account-fixture' },
    }, { status: 403 }));

    try {
      const response = await request(app).post('/api/v1/calls')
        .set('Authorization', `Bearer ${horizonAgentToken}`).send({ leadId, record: false });
      expect(response.status).toBe(502);
      expect(response.body.error).toMatchObject({ code: 'EXOTEL_CALL_ERROR', message: expect.stringContaining('insufficient calling credit'), details: { providerStatus: 403 } });
      expect(response.text).not.toContain('provider-private-account-fixture');
      expect(spy).toHaveBeenCalledTimes(1);
      expect(await prisma.call.findFirst({ where: { organizationId: horizonId, leadId, status: 'FAILED' }, orderBy: { createdAt: 'desc' } }))
        .toMatchObject({ providerCallId: null, outcome: 'Provider rejected call request' });
    } finally {
      spy.mockRestore();
    }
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
    expect(saved.recording?.noticePlayed).toBe(true);
  });

  it('checks tenant, recording consent, notice and current lead consent before fetching audio', async () => {
    const fetchAudio = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), {
      headers: { 'content-type': 'audio/mpeg' },
    }));
    const playback = (token: string) => request(app).get(`/api/v1/calls/${callId}/recording`).set('Authorization', `Bearer ${token}`);
    try {
      expect((await playback(apexManagerToken)).status).toBe(404);
      expect((await request(app).get(`/api/v1/calls/${callId}/recording`)).status).toBe(401);
      expect(fetchAudio).not.toHaveBeenCalled();
      const detail = await request(app).get(`/api/v1/calls/${callId}`).set('Authorization', `Bearer ${horizonAgentToken}`);
      expect(detail.body.data.recording.status).toBe('AVAILABLE');
      expect(detail.body.data.recording).not.toHaveProperty('providerRecordingUrl');
      const history = await request(app).get(`/api/v1/calls/lead/${leadId}`).set('Authorization', `Bearer ${horizonAgentToken}`);
      expect(history.status).toBe(200);
      expect(history.body.data.find((call: { id: string }) => call.id === callId).recording).not.toHaveProperty('providerRecordingUrl');

      await prisma.callRecording.update({ where: { callId }, data: { consentObtained: false } });
      expect((await playback(horizonAgentToken)).status).toBe(403);
      await prisma.callRecording.update({ where: { callId }, data: { consentObtained: true, noticePlayed: false } });
      expect((await playback(horizonAgentToken)).status).toBe(403);
      await prisma.callRecording.update({ where: { callId }, data: { noticePlayed: true, organizationId: apexId } });
      expect((await playback(horizonAgentToken)).status).toBe(404);
      await prisma.callRecording.update({ where: { callId }, data: { organizationId: horizonId } });
      await prisma.lead.update({ where: { id: leadId }, data: { consentCallRecording: false } });
      expect((await playback(horizonAgentToken)).status).toBe(403);
      expect(fetchAudio).not.toHaveBeenCalled();

      await prisma.lead.update({ where: { id: leadId }, data: { consentCallRecording: true } });
      const allowed = await playback(horizonAgentToken);
      expect(allowed.status).toBe(200);
      expect(allowed.headers['cache-control']).toBe('private, no-store');
      expect(allowed.headers['content-type']).toBe('audio/mpeg');
      expect(fetchAudio).toHaveBeenCalledTimes(1);
      expect(fetchAudio.mock.calls[0][1]?.redirect).toBe('manual');
    } finally {
      fetchAudio.mockRestore();
      await prisma.lead.update({ where: { id: leadId }, data: { consentCallRecording: true } });
    }
  });

  it('routes inbound calls only to the mapped workspace and ignores unsolicited recording links', async () => {
    const local = await prisma.lead.create({ data: { organizationId: horizonId, phone: callerNumber, fullName: 'Routed inbound fixture' } });
    const foreign = await prisma.lead.create({ data: { organizationId: apexId, phone: callerNumber, fullName: 'Other workspace fixture' } });
    fixtureLeads.push(local.id, foreign.id);
    env.INBOUND_PROVIDER_ROUTES = JSON.stringify([route(horizonId)]);
    const payload = { CallSid: `${providerCallId}_inbound`, From: callerNumber, To: inboundNumber, AccountSid: 'test-account',
      RecordingUrl: 'https://recordings.exotel.com/inbound-fixture.mp3', Status: 'ringing' };
    const first = await request(app).get('/api/v1/webhooks/exotel/inbound').set('Authorization', auth).query(payload);
    expect(first.status).toBe(200);
    const replay = await request(app).get('/api/v1/webhooks/exotel/inbound').set('Authorization', auth).query(payload);
    expect(replay.status).toBe(200);
    const rows = await prisma.call.findMany({ where: { providerCallId: payload.CallSid }, include: { recording: true } });
    expect(rows).toEqual([expect.objectContaining({ direction: 'INBOUND', organizationId: horizonId, leadId: local.id, recording: null })]);
    expect(await prisma.webhookEvent.count({ where: { externalEventId: { startsWith: `${payload.CallSid}:` }, organizationId: horizonId } })).toBe(1);

    env.INBOUND_PROVIDER_ROUTES = JSON.stringify([route(apexId)]);
    const wrongWorkspace = await request(app).post('/api/v1/webhooks/exotel/status').set('Authorization', auth)
      .send({ ...payload, Status: 'completed' });
    expect(wrongWorkspace.body.data.quarantined).toBe(true);
    expect((await prisma.call.findUniqueOrThrow({ where: { id: rows[0].id } })).status).toBe('RINGING');
  });

  it('quarantines an unknown caller, unmapped number, ambiguous destination, and wrong provider account', async () => {
    const inbound = (suffix: string, overrides: Record<string, string> = {}) => request(app)
      .get('/api/v1/webhooks/exotel/inbound').set('Authorization', auth)
      .query({ CallSid: `${providerCallId}_${suffix}`, From: '+12025550172', To: inboundNumber, AccountSid: 'test-account', ...overrides });
    env.INBOUND_PROVIDER_ROUTES = JSON.stringify([route(horizonId)]);
    expect((await inbound('unknown_caller')).status).toBe(422);
    expect((await inbound('unknown_caller')).status).toBe(422);
    expect((await inbound('unmapped', { To: '+12025550173' })).status).toBe(422);
    expect((await inbound('wrong_account', { AccountSid: 'foreign-account' })).status).toBe(422);
    env.INBOUND_PROVIDER_ROUTES = JSON.stringify([route(horizonId), route(apexId)]);
    expect((await inbound('ambiguous')).status).toBe(422);
    for (const [suffix, reason] of Object.entries({ unknown_caller: 'UNKNOWN_WORKSPACE_CALLER', unmapped: 'UNMAPPED_PROVIDER_DESTINATION',
      wrong_account: 'UNVERIFIED_PROVIDER_ACCOUNT', ambiguous: 'AMBIGUOUS_PROVIDER_ROUTE' })) {
      const sid = `${providerCallId}_${suffix}`;
      expect(await prisma.call.count({ where: { providerCallId: sid } })).toBe(0);
      const ignored = await prisma.webhookEvent.findMany({ where: { externalEventId: { startsWith: `${sid}:` } } });
      expect(ignored).toEqual([expect.objectContaining({ organizationId: null, status: 'IGNORED', payload: {}, errorMessage: reason })]);
    }
  });

  it('rejects unauthenticated Exotel callbacks', async () => {
    const response = await request(app).post('/api/v1/webhooks/exotel/status').send({ CallSid: 'unauthorized' });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('INVALID_WEBHOOK_AUTH');
  });
});
