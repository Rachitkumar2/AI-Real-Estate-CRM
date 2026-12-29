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

    expect(d.kpis.totalLeads).toBeGreaterThanOrEqual(8);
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
