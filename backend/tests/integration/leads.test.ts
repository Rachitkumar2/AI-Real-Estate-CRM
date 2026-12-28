import request from 'supertest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/config/prisma';

describe('Lead Management & Tenant Isolation APIs', () => {
  const app = createApp();
  let horizonManagerToken = '';
  let horizonAgentToken = '';
  let apexManagerToken = '';
  let createdLeadId = '';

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
    horizonAgentToken = ha.body.data.accessToken;
    apexManagerToken = am.body.data.accessToken;
  });

  afterAll(async () => {
    if (createdLeadId) {
      await prisma.lead.deleteMany({ where: { id: createdLeadId } });
    }
    await prisma.$disconnect();
  });

  it('POST /api/v1/leads should create a lead with normalized E.164 phone', async () => {
    const res = await request(app)
      .post('/api/v1/leads')
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({
        fullName: 'Test Buyer One',
        phone: '9811122233',
        email: 'test.buyer.one@example.test',
        source: 'WEBSITE',
        location: 'Rajpur Road, Dehradun',
        propertyType: 'APARTMENT',
        minBudget: 8000000,
        maxBudget: 9500000,
        priority: 'HIGH',
      });

    expect(res.status).toBe(201);
    expect(res.body.data.phone).toBe('+919811122233');
    createdLeadId = res.body.data.id;
  });

  it('POST /api/v1/leads should detect duplicate phone/email within the same organization', async () => {
    const res = await request(app)
      .post('/api/v1/leads')
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({
        fullName: 'Duplicate Buyer',
        phone: '+919811122233',
      });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_LEAD');
  });

  it('GET /api/v1/leads/:id from another organization should return 404 (tenant isolation)', async () => {
    const res = await request(app)
      .get(`/api/v1/leads/${createdLeadId}`)
      .set('Authorization', `Bearer ${apexManagerToken}`);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('LEAD_NOT_FOUND');
  });

  it('PATCH /api/v1/leads/:id/stage should require lostReason when stage is LOST', async () => {
    const badRes = await request(app)
      .patch(`/api/v1/leads/${createdLeadId}/stage`)
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({ stage: 'LOST' });

    expect(badRes.status).toBe(400);
    expect(badRes.body.error.code).toBe('LOST_REASON_REQUIRED');

    const okRes = await request(app)
      .patch(`/api/v1/leads/${createdLeadId}/stage`)
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({ stage: 'QUALIFIED', reason: 'Confirmed budget and timeline' });

    expect(okRes.status).toBe(200);
    expect(okRes.body.data.stage).toBe('QUALIFIED');
  });

  it('POST /api/v1/leads/:id/notes and GET /timeline should record and return unified timeline', async () => {
    const noteRes = await request(app)
      .post(`/api/v1/leads/${createdLeadId}/notes`)
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({
        title: 'Initial call note',
        description: 'Buyer prefers east-facing 3 BHK',
      });

    expect(noteRes.status).toBe(201);

    const timelineRes = await request(app)
      .get(`/api/v1/leads/${createdLeadId}/timeline`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);

    expect(timelineRes.status).toBe(200);
    expect(Array.isArray(timelineRes.body.data)).toBe(true);
    expect(timelineRes.body.data.length).toBeGreaterThanOrEqual(3);
  });

  it('DELETE /api/v1/leads/:id should be forbidden for AGENT and allowed for MANAGER', async () => {
    const agentDelete = await request(app)
      .delete(`/api/v1/leads/${createdLeadId}`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    expect(agentDelete.status).toBe(403);

    const managerDelete = await request(app)
      .delete(`/api/v1/leads/${createdLeadId}`)
      .set('Authorization', `Bearer ${horizonManagerToken}`);
    expect(managerDelete.status).toBe(200);
    createdLeadId = '';
  });
});
