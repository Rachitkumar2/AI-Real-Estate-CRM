import request from 'supertest';
import { createApp } from '../../src/app';
import { env } from '../../src/config/env';
import { prisma } from '../../src/config/prisma';
import { gmailService } from '../../src/services/gmail.service';
import { twilioWhatsAppAdapter } from '../../src/integrations/whatsapp/twilioWhatsapp.adapter';
import { twilioSmsAdapter } from '../../src/integrations/sms/twilioSms.adapter';

describe('Gmail outbound communication', () => {
  const app = createApp();
  const sendScope = 'https://www.googleapis.com/auth/gmail.send';
  const config = {
    GMAIL_CLIENT_ID: env.GMAIL_CLIENT_ID,
    GMAIL_CLIENT_SECRET: env.GMAIL_CLIENT_SECRET,
    GMAIL_REDIRECT_URI: env.GMAIL_REDIRECT_URI,
    GMAIL_TOKEN_ENCRYPTION_KEY: env.GMAIL_TOKEN_ENCRYPTION_KEY,
  };
  let organizationId = '';
  let leadId = '';
  let optedOutId = '';
  let manager = '';
  let otherTenant = '';

  beforeAll(async () => {
    Object.assign(env, {
      GMAIL_CLIENT_ID: 'gmail-test-client',
      GMAIL_CLIENT_SECRET: 'gmail-test-secret',
      GMAIL_REDIRECT_URI: 'http://localhost:5000/api/v1/communications/email/oauth/callback',
      GMAIL_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    });
    const [registration, otherLogin] = await Promise.all([
      request(app).post('/api/v1/auth/register').send({
        organizationName: `Gmail Send ${Date.now()}`, name: 'Mail Manager',
        email: `gmail-send-${Date.now()}@example.test`, password: 'Password@123',
      }),
      request(app).post('/api/v1/auth/login').send({ email: 'manager@apex.test', password: 'Password@123' }),
    ]);
    expect(registration.status).toBe(201);
    expect(otherLogin.status).toBe(200);
    organizationId = registration.body.data.organization.id;
    manager = `Bearer ${registration.body.data.accessToken}`;
    otherTenant = `Bearer ${otherLogin.body.data.accessToken}`;
    const [lead, optedOut] = await Promise.all([
      prisma.lead.create({ data: { organizationId, fullName: 'Existing Portal Lead', phone: '+14155550123', source: 'PORTAL', email: 'buyer@example.test', tags: ['gmail-noise'], consentEmail: true,
        consentHistory: { create: { organizationId, channel: 'EMAIL', allowed: true } } } }),
      prisma.lead.create({ data: { organizationId, fullName: 'Opted-out Contact', phone: '+14155550124', source: 'OTHER', consentEmail: false } }),
    ]);
    leadId = lead.id;
    optedOutId = optedOut.id;
  });

  afterEach(() => { jest.restoreAllMocks(); });

  afterAll(async () => {
    Object.assign(env, config);
    if (organizationId) await prisma.organization.delete({ where: { id: organizationId } });
    await prisma.$disconnect();
  });

  it('connects with send and identity permissions and sends from the stored connection', async () => {
    const oauth = await request(app).get('/api/v1/communications/email/oauth/start').set('Authorization', manager);
    expect(oauth.status).toBe(200);
    const authorization = new URL(oauth.body.data.authorizationUrl);
    expect(authorization.searchParams.get('scope')?.split(' ')).toEqual(['openid', 'email', sendScope]);
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === 'https://oauth2.googleapis.com/token') {
        return Response.json({ access_token: 'fixture-token', refresh_token: 'fixture-refresh', expires_in: 600, scope: `openid email ${sendScope}` });
      }
      if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
        return Response.json({ email: 'sender@example.test', email_verified: true });
      }
      if (url === 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send') {
        expect(init?.method).toBe('POST');
        expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fixture-token');
        const raw = JSON.parse(String(init?.body)).raw;
        expect(Buffer.from(raw, 'base64url').toString()).toContain(
          'From: sender@example.test\r\nTo: buyer@example.test\r\nSubject: Viewing details',
        );
        return Response.json({ id: 'gmail-sent-fixture', threadId: 'gmail-thread-fixture' });
      }
      throw new Error('Unexpected external request');
    });

    const callback = await request(app).get('/api/v1/communications/email/oauth/callback')
      .query({ code: 'fixture-code', state: authorization.searchParams.get('state') });
    expect(callback.status).toBe(302);
    const redirect = new URL(callback.headers.location);
    expect(redirect.pathname + redirect.search).toBe('/inbox?gmail=connected');
    const status = await request(app).get('/api/v1/communications/email/status').set('Authorization', manager);
    expect(status.body.data).toEqual({ connected: true, emailAddress: 'sender@example.test' });

    const consentPath = `/api/v1/leads/${leadId}/consent`;
    const recipient = 'buyer@example.test';
    expect((await request(app).patch(consentPath).set('Authorization', manager)
      .send({ EMAIL: false, source: 'PHONE_CONVERSATION', expectedContact: recipient })).status).toBe(200);
    const blocked = await request(app).post('/api/v1/communications/email/send').set('Authorization', manager)
      .send({ leadId, to: recipient, subject: 'Viewing details', body: 'See you at the viewing.' });
    expect(blocked.body.error.code).toBe('EMAIL_OPT_OUT');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((await request(app).patch(consentPath).set('Authorization', manager)
      .send({ EMAIL: true, source: 'EMAIL_REPLY', expectedContact: recipient })).status).toBe(200);

    const sent = await request(app).post('/api/v1/communications/email/send').set('Authorization', manager)
      .send({ leadId, to: 'buyer@example.test', subject: 'Viewing details', body: 'See you at the viewing.' });
    expect(sent.status).toBe(201);
    expect(sent.body.data).toMatchObject({
      organizationId, leadId, channel: 'EMAIL', direction: 'OUTBOUND', status: 'SENT',
      providerMessageId: 'gmail-sent-fixture', threadId: 'gmail-thread-fixture', toAddress: 'buyer@example.test',
    });

    const history = await request(app).get(`/api/v1/communications/lead/${leadId}`).set('Authorization', manager);
    expect(history.body.data).toEqual([expect.objectContaining({ id: sent.body.data.id, subject: 'Viewing details' })]);
    const inbox = await request(app).get('/api/v1/communications/inbox?channel=EMAIL').set('Authorization', manager);
    expect(inbox.body.data).toEqual([expect.objectContaining({ id: sent.body.data.id, lead: expect.objectContaining({ id: leadId }) })]);
    expect(await prisma.lead.count({ where: { organizationId } })).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    fetchMock.mockResolvedValueOnce(Response.json({ error: { message: 'Invalid Gmail credentials' } }, { status: 401 }));
    const rejected = await request(app).post('/api/v1/communications/email/send').set('Authorization', manager)
      .send({ leadId, to: 'buyer@example.test', subject: 'Rejected message', body: 'Should not appear in history.' });
    expect(rejected.status).toBe(409);
    expect(rejected.body.error.code).toBe('GMAIL_RECONNECT_REQUIRED');
    expect(await prisma.communication.count({ where: { organizationId, leadId } })).toBe(1);
  });

  it('returns to the Inbox when Gmail authorization is declined', async () => {
    const callback = await request(app).get('/api/v1/communications/email/oauth/callback')
      .query({ error: 'access_denied' });
    expect(callback.status).toBe(302);
    const redirect = new URL(callback.headers.location);
    expect(redirect.pathname + redirect.search).toBe('/inbox?gmail=error');
  });

  it('keeps WhatsApp and SMS available if the Gmail connection status lookup fails', async () => {
    jest.spyOn(gmailService, 'getConnection').mockRejectedValue(new Error('Fixture Gmail status failure'));
    jest.spyOn(twilioWhatsAppAdapter, 'isConfigured').mockReturnValue(true);
    jest.spyOn(twilioSmsAdapter, 'isConfigured').mockReturnValue(true);

    const status = await request(app).get('/api/v1/communications/email/status').set('Authorization', manager);
    expect(status.status).toBe(500);
    const capabilities = await request(app).get('/api/v1/communications/capabilities').set('Authorization', manager);
    expect(capabilities.status).toBe(200);
    expect(capabilities.body.data).toMatchObject({
      whatsappConfigured: true, smsConfigured: true, gmailConfigured: true,
      gmailConnected: false, gmailStatusUnavailable: true, gmailAddress: null,
    });
  });

  it('blocks cross-tenant and opted-out sends before accessing Gmail', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('Unexpected Gmail call'));
    const send = (id: string, auth: string) => request(app).post('/api/v1/communications/email/send').set('Authorization', auth)
      .send({ leadId: id, to: 'buyer@example.test', subject: 'Viewing', body: 'Viewing details.' });
    expect((await send(leadId, otherTenant)).status).toBe(404);
    expect((await send(optedOutId, manager)).body.error.code).toBe('EMAIL_OPT_OUT');
    const differentRecipient = await request(app).post('/api/v1/communications/email/send').set('Authorization', manager)
      .send({ leadId, to: 'alternate@example.test', subject: 'Viewing', body: 'Viewing details.' });
    expect(differentRecipient.body.error.code).toBe('EMAIL_RECIPIENT_MISMATCH');
    expect((await request(app).get(`/api/v1/communications/lead/${leadId}`).set('Authorization', otherTenant)).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('hides historical Gmail import noise from the lead list and keeps genuine leads visible', async () => {
    const [noise, customer] = await Promise.all([
      prisma.lead.create({ data: {
        organizationId, fullName: 'Amazon Pay Newsletter Fixture', phone: '+14155550125',
        source: 'EMAIL', tags: ['gmail-noise'],
      } }),
      prisma.lead.create({ data: {
        organizationId, fullName: 'Gmail Customer Fixture', phone: '+14155550126',
        source: 'EMAIL', tags: ['gmail-noise'],
      } }),
    ]);
    const incoming = { organizationId, channel: 'EMAIL', provider: 'gmail', direction: 'INBOUND', status: 'RECEIVED', body: 'Fixture' } as const;
    await prisma.communication.createMany({ data: [
      { ...incoming, leadId: noise.id, gmailRelevance: 'IRRELEVANT' },
      { ...incoming, leadId: customer.id, gmailRelevance: 'RELEVANT' },
    ] });
    const list = await request(app).get('/api/v1/leads').set('Authorization', manager);
    expect(list.status).toBe(200);
    expect(list.body.pagination.total).toBe(3);
    expect(list.body.data.map((lead: { id: string }) => lead.id).sort()).toEqual([leadId, optedOutId, customer.id].sort());
    const search = await request(app).get('/api/v1/leads').query({ search: noise.fullName }).set('Authorization', manager);
    expect(search.status).toBe(200);
    expect(search.body.pagination.total).toBe(0);
    expect(await prisma.lead.count({ where: { id: noise.id } })).toBe(1);
    expect(await prisma.communication.count({ where: { leadId: noise.id } })).toBe(1);
  });

  it('keeps Gmail ingestion and exclusion-management endpoints disabled', async () => {
    const legacyRoutes = await Promise.all([
      request(app).patch('/api/v1/leads/gmail-noise').set('Authorization', manager),
      request(app).post('/api/v1/communications/email/sync').set('Authorization', manager),
      request(app).post('/api/v1/communications/email/reclassify').set('Authorization', manager),
      request(app).get('/api/v1/communications/email/review-queue').set('Authorization', manager),
    ]);
    expect(legacyRoutes.map((response) => response.status)).toEqual([400, 404, 404, 404]);
  });

  it('requires read-only authorization and a workspace connection for labeled reply sync', async () => {
    const originalLabel = env.GMAIL_SYNC_LABEL;
    env.GMAIL_SYNC_LABEL = 'EstateFlow test';
    try {
      const sync = (token: string) => request(app).post('/api/v1/communications/email/sync').set('Authorization', token);
      const withoutReadScope = await sync(manager);
      expect(withoutReadScope.status).toBe(409);
      expect(withoutReadScope.body.error.code).toBe('GMAIL_READ_SCOPE_REQUIRED');
      const otherWorkspace = await sync(otherTenant);
      expect(otherWorkspace.status).toBe(409);
      expect(otherWorkspace.body.error.code).toBe('GMAIL_NOT_CONNECTED');
    } finally {
      env.GMAIL_SYNC_LABEL = originalLabel;
    }
  });
});
