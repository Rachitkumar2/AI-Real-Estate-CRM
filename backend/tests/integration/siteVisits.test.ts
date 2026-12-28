import request from 'supertest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/config/prisma';

describe('Site Visits & Activity Timeline APIs', () => {
  const app = createApp();
  let horizonAgentToken = '';
  let apexManagerToken = '';
  let horizonLeadId = '';
  let horizonPropertyId = '';
  let createdVisitId = '';
  let createdFollowUpTaskId = '';

  beforeAll(async () => {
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

    const [leadsRes, propsRes] = await Promise.all([
      request(app)
        .get('/api/v1/leads?search=Arjun')
        .set('Authorization', `Bearer ${horizonAgentToken}`),
      request(app)
        .get('/api/v1/properties?search=Westside')
        .set('Authorization', `Bearer ${horizonAgentToken}`),
    ]);

    horizonLeadId = leadsRes.body.data[0].id;
    horizonPropertyId = propsRes.body.data[0].id;
  });

  afterAll(async () => {
    if (createdFollowUpTaskId) {
      await prisma.task.deleteMany({ where: { id: createdFollowUpTaskId } });
    }
    if (createdVisitId) {
      await prisma.siteVisit.deleteMany({ where: { id: createdVisitId } });
    }
    await prisma.$disconnect();
  });

  it('POST /api/v1/site-visits should schedule a visit, create follow-up task, and log activity', async () => {
    const scheduledAt = new Date(Date.now() + 72 * 3600 * 1000).toISOString();
    const res = await request(app)
      .post('/api/v1/site-visits')
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({
        leadId: horizonLeadId,
        propertyId: horizonPropertyId,
        scheduledAt,
        createFollowUpTask: true,
      });

    expect(res.status).toBe(201);
    expect(res.body.data.visit.status).toBe('SCHEDULED');
    expect(res.body.data.followUpTask).toBeTruthy();

    createdVisitId = res.body.data.visit.id;
    createdFollowUpTaskId = res.body.data.followUpTask.id;

    const activitiesRes = await request(app)
      .get(`/api/v1/leads/${horizonLeadId}/activities`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    expect(
      activitiesRes.body.data.some((a: any) => a.type === 'SITE_VISIT' && a.title === 'Site visit scheduled')
    ).toBe(true);
  });

  it('GET /api/v1/site-visits/:id from another organization should return 404', async () => {
    const res = await request(app)
      .get(`/api/v1/site-visits/${createdVisitId}`)
      .set('Authorization', `Bearer ${apexManagerToken}`);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('SITE_VISIT_NOT_FOUND');
  });

  it('PATCH /api/v1/site-visits/:id should reschedule and record customer feedback', async () => {
    const newTime = new Date(Date.now() + 96 * 3600 * 1000).toISOString();
    const res = await request(app)
      .patch(`/api/v1/site-visits/${createdVisitId}`)
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({
        scheduledAt: newTime,
        customerFeedback: 'Requested Sunday morning slot instead',
      });

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('RESCHEDULED');
    expect(res.body.data.customerFeedback).toBe('Requested Sunday morning slot instead');
  });

  it('PATCH /api/v1/site-visits/:id/cancel should cancel the visit and log activity', async () => {
    const res = await request(app)
      .patch(`/api/v1/site-visits/${createdVisitId}/cancel`)
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({ reason: 'Buyer travelling out of town' });

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('CANCELLED');
  });
});
