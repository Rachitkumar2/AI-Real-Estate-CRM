import request from 'supertest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/config/prisma';

describe('Site Visits Management, Activity Timeline and Tenant Isolation', () => {
  const app = createApp();
  let manager = '';
  let agentA = '';
  let agentB = '';
  let otherManager = '';
  let organizationId = '';
  let agentAId = '';
  let agentBId = '';
  let otherManagerId = '';
  let leadId = '';
  let propertyId = '';

  beforeAll(async () => {
    const login = (email: string) => request(app).post('/api/v1/auth/login').send({ email, password: 'Password@123' });
    const [hm, ha, hb, am] = await Promise.all([
      login('manager@horizon.test'), login('agent.a@horizon.test'),
      login('agent.b@horizon.test'), login('manager@apex.test'),
    ]);
    expect([hm.status, ha.status, hb.status, am.status]).toEqual([200, 200, 200, 200]);
    [manager, agentA, agentB, otherManager] = [hm, ha, hb, am].map((res) => `Bearer ${res.body.data.accessToken}`);
    organizationId = hm.body.data.organization.id;
    agentAId = ha.body.data.user.id;
    agentBId = hb.body.data.user.id;
    otherManagerId = am.body.data.user.id;
    const lead = await prisma.lead.create({ data: {
      organizationId, fullName: 'Visit testing client', phone: '+14155550184',
    } });
    leadId = lead.id;
    const property = await prisma.property.create({ data: {
      organizationId, projectName: 'Visit testing project', title: 'Visit testing property',
      location: 'Fixture location', propertyType: 'APARTMENT', price: 2500000,
    } });
    propertyId = property.id;
  });

  afterAll(async () => {
    if (leadId) await prisma.lead.delete({ where: { id: leadId, organizationId } });
    if (propertyId) await prisma.property.delete({ where: { id: propertyId, organizationId } });
    await prisma.$disconnect();
  });

  const future = (hours = 48) => new Date(Date.now() + hours * 3600000).toISOString();
  const schedule = (authorization = manager, input: Record<string, unknown> = {}) =>
    request(app).post('/api/v1/site-visits').set('Authorization', authorization).send({
      leadId, propertyId, assignedToId: agentAId, scheduledAt: future(), createFollowUpTask: false, ...input,
    });
  const detail = (id: string, authorization = manager) => request(app).get(`/api/v1/site-visits/${id}`).set('Authorization', authorization);
  const update = (id: string, changes: Record<string, unknown>, authorization = manager) =>
    request(app).patch(`/api/v1/site-visits/${id}`).set('Authorization', authorization).send(changes);
  const cancel = (id: string, authorization = manager) => request(app).patch(`/api/v1/site-visits/${id}/cancel`)
    .set('Authorization', authorization).send({ reason: 'Buyer is travelling' });

  it('schedules a visit with notes, assigns its agent, and creates an optional follow-up task', async () => {
    const scheduledAt = future();
    const result = await schedule(manager, { scheduledAt, customerFeedback: 'Bring a printed brochure', createFollowUpTask: true });
    expect(result.status).toBe(201);
    expect(result.body.data.visit).toMatchObject({
      leadId, propertyId, assignedToId: agentAId, scheduledAt, status: 'SCHEDULED', customerFeedback: 'Bring a printed brochure',
    });
    expect(result.body.data.followUpTask).toMatchObject({ leadId, assignedToId: agentAId, organizationId });
    const refreshed = await detail(result.body.data.visit.id);
    expect(refreshed.body.data.customerFeedback).toBe('Bring a printed brochure');
    expect(refreshed.body.data.history).toEqual([expect.objectContaining({ title: 'Site visit scheduled' })]);
  });

  it('reschedules, reassigns, edits notes and persists the updated details and visit history', async () => {
    const created = await schedule();
    expect(created.status).toBe(201);
    const id = created.body.data.visit.id;
    const newTime = future(96);
    const result = await update(id, { scheduledAt: newTime, assignedToId: agentBId, customerFeedback: 'Requested another slot' });
    expect(result.status).toBe(200);
    expect(result.body.data).toMatchObject({
      scheduledAt: newTime, assignedToId: agentBId, status: 'RESCHEDULED', customerFeedback: 'Requested another slot',
    });
    const refreshed = await detail(id);
    expect(refreshed.body.data).toMatchObject({ scheduledAt: newTime, assignedToId: agentBId, status: 'RESCHEDULED' });
    expect(refreshed.body.data.history.map((event: { title: string }) => event.title))
      .toEqual(['Site visit rescheduled', 'Site visit scheduled']);
    expect((await detail(id, agentA)).status).toBe(404);
    expect((await detail(id, agentB)).status).toBe(200);
  });

  it('lets the assigned agent add notes and complete a visit, but blocks agent scheduling, rescheduling, reassignment, and cancellation', async () => {
    const created = await schedule();
    expect(created.status).toBe(201);
    const id = created.body.data.visit.id;
    expect((await schedule(agentA)).status).toBe(403);
    expect((await update(id, { scheduledAt: future(72) }, agentA)).status).toBe(403);
    expect((await update(id, { assignedToId: agentBId }, agentA)).status).toBe(403);
    expect((await update(id, { status: 'COMPLETED' }, agentB)).status).toBe(404);
    expect((await cancel(id, agentA)).status).toBe(403);
    expect((await update(id, { customerFeedback: 'Customer visited the property' }, agentA)).status).toBe(200);
    expect((await update(id, { status: 'COMPLETED' }, agentA)).status).toBe(200);
    const refreshed = await detail(id, agentA);
    expect(refreshed.body.data).toMatchObject({ status: 'COMPLETED', customerFeedback: 'Customer visited the property' });
    expect(refreshed.body.data.history).toBeUndefined();
    expect((await cancel(id)).status).toBe(409);
  });

  it('cancels a visit without replacing its notes and records the reason in visit history', async () => {
    const created = await schedule(manager, { customerFeedback: 'Original visit notes' });
    expect(created.status).toBe(201);
    const id = created.body.data.visit.id;
    const result = await cancel(id);
    expect(result.status).toBe(200);
    const refreshed = await detail(id);
    expect(refreshed.body.data).toMatchObject({ status: 'CANCELLED', customerFeedback: 'Original visit notes' });
    expect(refreshed.body.data.history[0]).toMatchObject({
      title: 'Site visit cancelled', description: expect.stringContaining('Buyer is travelling'),
    });
  });

  it('filters by text, dates, property, status and assignee while preserving role-scoped dashboard totals', async () => {
    const scheduledAt = future(120);
    const response = await schedule(manager, { scheduledAt, customerFeedback: 'unique notes for search' });
    expect(response.status).toBe(201);
    const id = response.body.data.visit.id;
    const start = new Date(Date.parse(scheduledAt) - 1000).toISOString();
    const end = new Date(Date.parse(scheduledAt) + 1000).toISOString();
    const get = (authorization: string, query: Record<string, unknown>) => request(app)
      .get('/api/v1/site-visits').set('Authorization', authorization).query(query);
    const counts = { todayFrom: start, todayBefore: end };
    const filtered = await get(manager, {
      ...counts, search: 'unique notes', propertyId, assignedToId: agentAId, from: start, before: end,
      status: 'SCHEDULED', upcoming: 'true',
    });
    expect(filtered.status).toBe(200);
    expect(filtered.body.pagination.total).toBe(1);
    expect(filtered.body.data[0].id).toBe(id);
    expect(filtered.body.summary).toEqual(expect.objectContaining({
      total: expect.any(Number), scheduled: expect.any(Number), completed: expect.any(Number),
      cancelled: expect.any(Number), upcoming: expect.any(Number), today: 1,
    }));
    const scoped = await get(agentB, { ...counts, assignedToId: agentAId, propertyId });
    expect(scoped.status).toBe(200);
    expect(scoped.body.pagination.total).toBe(0);
    expect(scoped.body.summary.today).toBe(0);
    const inverted = await get(manager, { from: end, before: start });
    expect(inverted.status).toBe(400);
  });

  it('isolates visit details, assignment, and changes across workspaces', async () => {
    const created = await schedule();
    expect(created.status).toBe(201);
    const id = created.body.data.visit.id;
    expect((await detail(id, otherManager)).status).toBe(404);
    expect((await update(id, { customerFeedback: 'Outside workspace' }, otherManager)).status).toBe(404);
    expect((await cancel(id, otherManager)).status).toBe(404);
    expect((await update(id, { assignedToId: otherManagerId })).status).toBe(400);
    expect((await schedule(otherManager)).status).toBe(404);
  });
});
