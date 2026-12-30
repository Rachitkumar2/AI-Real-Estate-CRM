import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/config/prisma';

describe('Dashboard & Analytics APIs', () => {
  const app = createApp();
  let horizonManagerToken = '';
  let horizonAgentAToken = '';
  let horizonAgentAId = '';
  let horizonAgentBId = '';
  let apexManagerToken = '';

  beforeAll(async () => {
    const [hm, ha, am] = await Promise.all([
      request(app).post('/api/v1/auth/login').send({
        email: 'manager@horizon.test',
        password: 'Password@123',
      }),
      request(app).post('/api/v1/auth/login').send({
        email: 'agent.a@horizon.test',
        password: 'Password@123',
      }),
      request(app).post('/api/v1/auth/login').send({
        email: 'manager@apex.test',
        password: 'Password@123',
      }),
    ]);

    horizonManagerToken = hm.body.data.accessToken;
    horizonAgentAToken = ha.body.data.accessToken;
    horizonAgentAId = ha.body.data.user.id;
    apexManagerToken = am.body.data.accessToken;

    const agentB = await prisma.user.findUnique({ where: { email: 'agent.b@horizon.test' } });
    horizonAgentBId = agentB!.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('requires authentication on dashboard endpoints', async () => {
    const res = await request(app).get('/api/v1/dashboard/analytics');
    expect(res.status).toBe(401);
  });

  it('computes real tenant-scoped KPIs, funnel, source, location, and conversion rate for MANAGER', async () => {
    const res = await request(app)
      .get('/api/v1/dashboard/analytics')
      .set('Authorization', `Bearer ${horizonManagerToken}`);

    expect(res.status).toBe(200);
    const d = res.body.data;

    const horizonLeadCount = await prisma.lead.count({ where: { organization: { slug: 'horizon-estates' } } });
    expect(d.kpis.totalLeads).toBe(horizonLeadCount);
    expect(d.kpis.availableProperties).toBeGreaterThanOrEqual(4);
    expect(d.conversion.formula).toMatch(/Booked leads/);
    expect(d.conversion.conversionRate).toBe(
      Number(((d.kpis.bookedLeads / d.kpis.totalLeads) * 100).toFixed(1))
    );
    expect(Array.isArray(d.funnel)).toBe(true);
    expect(d.funnel.some((s: any) => s.stage === 'NEW')).toBe(true);
    expect(d.funnel.some((s: any) => s.stage === 'BOOKED')).toBe(true);
    expect(Array.isArray(d.leadsBySource)).toBe(true);
    expect(Array.isArray(d.leadsByLocation)).toBe(true);
    expect(d.agentPerformance.length).toBeGreaterThanOrEqual(2);
    expect(d.kpis.avgFirstResponseMinutes).not.toBeNull();
  });

  it('enforces tenant isolation between Horizon Estates and Apex Realty', async () => {
    const [horizonRes, apexRes] = await Promise.all([
      request(app)
        .get('/api/v1/dashboard/overview')
        .set('Authorization', `Bearer ${horizonManagerToken}`),
      request(app)
        .get('/api/v1/dashboard/overview')
        .set('Authorization', `Bearer ${apexManagerToken}`),
    ]);

    expect(horizonRes.status).toBe(200);
    expect(apexRes.status).toBe(200);
    expect(horizonRes.body.data.kpis.totalLeads).not.toBe(apexRes.body.data.kpis.totalLeads);
  });

  it('enforces AGENT role scoping and blocks querying another agent ownerId', async () => {
    const ownRes = await request(app)
      .get('/api/v1/dashboard/agent-performance')
      .set('Authorization', `Bearer ${horizonAgentAToken}`);

    expect(ownRes.status).toBe(200);
    expect(ownRes.body.data).toHaveLength(1);
    expect(ownRes.body.data[0].agentId).toBe(horizonAgentAId);

    const forbiddenRes = await request(app)
      .get(`/api/v1/dashboard/analytics?ownerId=${horizonAgentBId}`)
      .set('Authorization', `Bearer ${horizonAgentAToken}`);

    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenRes.body.error.code).toBe('FORBIDDEN');
  });

  it('validates date ranges and handles empty dataset cohorts cleanly', async () => {
    const badDateRes = await request(app)
      .get('/api/v1/dashboard/analytics?startDate=2027-02-01&endDate=2027-01-01')
      .set('Authorization', `Bearer ${horizonManagerToken}`);

    expect(badDateRes.status).toBe(400);

    const emptyRes = await request(app)
      .get('/api/v1/dashboard/analytics?startDate=2035-01-01&endDate=2035-01-31')
      .set('Authorization', `Bearer ${horizonManagerToken}`);

    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body.data.kpis.totalLeads).toBe(0);
    expect(emptyRes.body.data.kpis.conversionRate).toBe(0);
    expect(emptyRes.body.data.kpis.avgFirstResponseMinutes).toBeNull();
  });

  it('counts only confirmed first responses for the authorized lead cohort', async () => {
    const agent = await prisma.user.findUniqueOrThrow({ where: { id: horizonAgentAId }, select: { organizationId: true } });
    const apex = await prisma.organization.findUniqueOrThrow({ where: { slug: 'apex-realty' }, select: { id: true } });
    const location = `First response fixture ${randomUUID()}`;
    const createdAt = new Date('2025-04-01T09:00:00Z');
    const at = (minutes: number) => new Date(createdAt.getTime() + minutes * 60_000);
    const createdLeadIds: string[] = [];
    const createLead = async (name: string, {
      organizationId = agent.organizationId, ownerId = horizonAgentAId, cachedResponse = false, noResponse = false,
    }: { organizationId?: string; ownerId?: string | null; cachedResponse?: boolean; noResponse?: boolean } = {}) => {
      const lead = await prisma.lead.create({ data: {
        organizationId, ownerId, fullName: name, phone: '+12025550150', createdAt,
        location: noResponse ? `${location} no response` : location,
        firstResponseAt: cachedResponse ? at(1) : null,
      } });
      createdLeadIds.push(lead.id);
      return { organizationId, leadId: lead.id };
    };

    try {
      const failed = await createLead('Rejected message', { cachedResponse: true, noResponse: true });
      const pending = await createLead('Pending message', { noResponse: true });
      const inbound = await createLead('Inbound only', { noResponse: true });
      const legacy = await createLead('Unconfirmed cached response', { cachedResponse: true, noResponse: true });
      const sent = await createLead('Sent email');
      const delivered = await createLead('Delivered SMS');
      const mixed = await createLead('Mixed message history', { cachedResponse: true });
      const answered = await createLead('Answered call');
      const completed = await createLead('Completed call');
      const otherAgent = await createLead('Another agent', { ownerId: horizonAgentBId });
      const otherWorkspace = await createLead('Another workspace', { organizationId: apex.id, ownerId: null });

      const outbound = { direction: 'OUTBOUND', provider: 'twilio_whatsapp', channel: 'WHATSAPP', body: 'Fixture message' } as const;
      await prisma.communication.createMany({ data: ([
        { ...failed, ...outbound, status: 'FAILED', sentAt: at(1), createdAt: at(1), errorMessage: 'Rejected by provider' },
        { ...pending, ...outbound, status: 'QUEUED', sentAt: at(2), createdAt: at(2) },
        { ...inbound, ...outbound, direction: 'INBOUND', status: 'READ', createdAt: at(3) },
        { ...legacy, ...outbound, status: 'SENT', sentAt: at(1), createdAt: at(1) },
        { ...sent, ...outbound, channel: 'EMAIL', status: 'SENT', provider: 'gmail', gmailRelevance: 'RELEVANT', sentAt: at(16), createdAt: at(17) },
        { ...delivered, ...outbound, channel: 'SMS', status: 'DELIVERED', provider: 'twilio_sms', createdAt: at(24) },
        { ...mixed, ...outbound, status: 'FAILED', createdAt: at(1) },
        { ...mixed, ...outbound, status: 'QUEUED', createdAt: at(2) },
        { ...mixed, ...outbound, direction: 'INBOUND', status: 'RECEIVED', createdAt: at(3) },
        { ...mixed, ...outbound, status: 'SENT', sentAt: at(-1), createdAt: at(4) },
        { ...mixed, ...outbound, status: 'DELIVERED', sentAt: at(50), createdAt: at(51) },
        { ...mixed, ...outbound, status: 'READ', sentAt: at(32), createdAt: at(52) },
        { ...otherAgent, ...outbound, status: 'SENT', createdAt: at(80) },
        { ...otherWorkspace, ...outbound, status: 'SENT', createdAt: at(300) },
      ] satisfies Prisma.CommunicationCreateManyInput[]).map((message) => ({ ...message, providerMessageId: message.leadId === legacy.leadId ? null : randomUUID() })) });
      const outboundCall = { direction: 'OUTBOUND', provider: 'exotel', fromNumber: '+12025550151', toNumber: '+12025550150' } as const;
      await prisma.call.createMany({ data: ([
        { ...failed, ...outboundCall, status: 'FAILED', createdAt: at(1) },
        { ...failed, ...outboundCall, status: 'BUSY', createdAt: at(2) },
        { ...failed, ...outboundCall, status: 'NO_ANSWER', createdAt: at(3) },
        { ...pending, ...outboundCall, status: 'RINGING', createdAt: at(2) },
        { ...pending, ...outboundCall, status: 'INITIATED', createdAt: at(1) },
        { ...inbound, ...outboundCall, direction: 'INBOUND', status: 'ANSWERED', createdAt: at(4) },
        { ...answered, ...outboundCall, status: 'ANSWERED', startedAt: at(40), createdAt: at(38) },
        { ...completed, ...outboundCall, status: 'COMPLETED', startedAt: at(48), createdAt: at(46) },
        { ...mixed, ...outboundCall, status: 'COMPLETED', startedAt: at(55), createdAt: at(53) },
      ] satisfies Prisma.CallCreateManyInput[]).map((call) => ({ ...call, providerCallId: randomUUID() })) });

      const analytics = (token: string, filters?: Record<string, string>) =>
        request(app).get('/api/v1/dashboard/analytics').set('Authorization', `Bearer ${token}`).query({ location, ...filters });
      const [manager, owner, agentScoped, noResponse, outside, dated] = await Promise.all([
        analytics(horizonManagerToken),
        analytics(horizonManagerToken, { ownerId: horizonAgentAId }),
        analytics(horizonAgentAToken),
        analytics(horizonManagerToken, { location: `${location} no response` }),
        analytics(apexManagerToken),
        analytics(horizonAgentAToken, { startDate: createdAt.toISOString(), endDate: at(5).toISOString() }),
      ]);
      for (const response of [manager, owner, agentScoped, noResponse, outside, dated]) expect(response.status).toBe(200);
      expect(manager.body.data.kpis).toMatchObject({ totalLeads: 10, respondedLeadCount: 6, avgFirstResponseMinutes: 40 });
      for (const response of [owner, agentScoped, dated]) {
        expect(response.body.data.kpis).toMatchObject({ totalLeads: 9, respondedLeadCount: 5, avgFirstResponseMinutes: 32 });
      }
      expect(noResponse.body.data.kpis).toMatchObject({ totalLeads: 4, respondedLeadCount: 0, avgFirstResponseMinutes: null });
      expect(outside.body.data.kpis).toMatchObject({ totalLeads: 1, respondedLeadCount: 1, avgFirstResponseMinutes: 300 });
      expect(manager.body.data.communications.totals.calls).toBe(4);
    } finally {
      const leadId = { in: createdLeadIds };
      await prisma.$transaction([
        prisma.communication.deleteMany({ where: { leadId } }),
        prisma.call.deleteMany({ where: { leadId } }),
        prisma.lead.deleteMany({ where: { id: leadId } }),
      ]);
    }
  });

  it('supports source, location, and sub-endpoint routes consistently', async () => {
    const [funnelRes, sourceRes, locRes, commRes, followRes, aiRes] = await Promise.all([
      request(app)
        .get('/api/v1/dashboard/lead-funnel?location=Rajpur')
        .set('Authorization', `Bearer ${horizonManagerToken}`),
      request(app)
        .get('/api/v1/dashboard/leads-by-source')
        .set('Authorization', `Bearer ${horizonManagerToken}`),
      request(app)
        .get('/api/v1/dashboard/leads-by-location')
        .set('Authorization', `Bearer ${horizonManagerToken}`),
      request(app)
        .get('/api/v1/dashboard/communication-trends')
        .set('Authorization', `Bearer ${horizonManagerToken}`),
      request(app)
        .get('/api/v1/dashboard/follow-ups')
        .set('Authorization', `Bearer ${horizonManagerToken}`),
      request(app)
        .get('/api/v1/dashboard/ai-insights')
        .set('Authorization', `Bearer ${horizonManagerToken}`),
    ]);

    expect(funnelRes.status).toBe(200);
    expect(sourceRes.status).toBe(200);
    expect(locRes.status).toBe(200);
    expect(commRes.status).toBe(200);
    expect(followRes.status).toBe(200);
    expect(aiRes.status).toBe(200);
    // Outbound-only Gmail: communication totals exclude inbound Gmail
    expect(typeof commRes.body.data.totals.whatsapp).toBe('number');
  });
});
