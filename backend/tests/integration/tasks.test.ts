import request from 'supertest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/config/prisma';

describe('Tasks Management & Tenant Isolation APIs', () => {
  const app = createApp();
  let horizonManagerToken = '';
  let horizonAgentToken = '';
  let horizonAgentBToken = '';
  let apexManagerToken = '';
  let horizonOrganizationId = '';
  let horizonLeadId = '';
  let horizonAgentId = '';
  let horizonAgentBId = '';
  let apexManagerId = '';
  let createdTaskId = '';

  beforeAll(async () => {
    const [hm, ha, hb, am] = await Promise.all([
      request(app).post('/api/v1/auth/login').send({
        email: 'manager@horizon.test',
        password: 'Password@123',
      }),
      request(app).post('/api/v1/auth/login').send({
        email: 'agent.a@horizon.test',
        password: 'Password@123',
      }),
      request(app).post('/api/v1/auth/login').send({
        email: 'agent.b@horizon.test',
        password: 'Password@123',
      }),
      request(app).post('/api/v1/auth/login').send({
        email: 'manager@apex.test',
        password: 'Password@123',
      }),
    ]);

    horizonManagerToken = hm.body.data.accessToken;
    horizonAgentToken = ha.body.data.accessToken;
    horizonAgentBToken = hb.body.data.accessToken;
    apexManagerToken = am.body.data.accessToken;
    horizonOrganizationId = hm.body.data.organization.id;
    horizonAgentId = ha.body.data.user.id;
    horizonAgentBId = hb.body.data.user.id;
    apexManagerId = am.body.data.user.id;
    const fixtureLead = await prisma.lead.create({
      data: { organizationId: horizonOrganizationId, fullName: 'Task integration fixture', phone: '+14155550183' },
    });
    horizonLeadId = fixtureLead.id;
  });

  afterAll(async () => {
    if (horizonLeadId) await prisma.lead.delete({ where: { id: horizonLeadId, organizationId: horizonOrganizationId } });
    await prisma.$disconnect();
  });

  it('POST /api/v1/tasks should create a task and log an activity on the lead', async () => {
    const dueAt = new Date(Date.now() + 48 * 3600 * 1000).toISOString();
    const res = await request(app)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${horizonManagerToken}`)
      .send({
        leadId: horizonLeadId,
        assignedToId: horizonAgentId,
        title: 'Send floor plan PDF on WhatsApp',
        dueAt,
        priority: 'HIGH',
      });

    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('PENDING');
    createdTaskId = res.body.data.id;

    const activitiesRes = await request(app)
      .get(`/api/v1/leads/${horizonLeadId}/activities`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    expect(
      activitiesRes.body.data.some((a: any) => a.type === 'TASK' && a.title === 'Follow-up task created')
    ).toBe(true);
  });

  it('GET /api/v1/tasks?filter=overdue and upcoming should return filtered tasks', async () => {
    const overdue = await prisma.task.create({ data: {
      organizationId: horizonOrganizationId, leadId: horizonLeadId, assignedToId: horizonAgentId,
      title: 'Overdue task fixture', dueAt: new Date(Date.now() - 60_000),
    } });
    const overdueRes = await request(app)
      .get('/api/v1/tasks?filter=overdue')
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    expect(overdueRes.status).toBe(200);
    expect(overdueRes.body.data.map((task: { id: string }) => task.id)).toContain(overdue.id);

    const upcomingRes = await request(app)
      .get('/api/v1/tasks?filter=upcoming')
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    expect(upcomingRes.status).toBe(200);
    expect(upcomingRes.body.data.some((t: any) => t.id === createdTaskId)).toBe(true);
  });

  it('GET /api/v1/tasks/:id from another organization should return 404', async () => {
    const res = await request(app)
      .get(`/api/v1/tasks/${createdTaskId}`)
      .set('Authorization', `Bearer ${apexManagerToken}`);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('TASK_NOT_FOUND');
  });

  it('filters and counts matching tasks and exposes only the manager’s own workspace assignees', async () => {
    const listing = await request(app).get('/api/v1/tasks')
      .query({ search: 'floor plan', status: 'PENDING', priority: 'HIGH', assignedToId: horizonAgentId, leadId: horizonLeadId, limit: 1 })
      .set('Authorization', `Bearer ${horizonManagerToken}`);
    expect(listing.status).toBe(200);
    expect(listing.body.pagination.total).toBe(1);
    expect(listing.body.data[0].id).toBe(createdTaskId);
    const directory = await request(app).get('/api/v1/tasks/assignees').set('Authorization', `Bearer ${horizonManagerToken}`);
    expect(directory.status).toBe(200);
    expect(directory.body.data.map((item: { id: string }) => item.id)).toEqual(expect.arrayContaining([horizonAgentId, horizonAgentBId]));
    expect(directory.body.data.map((item: { id: string }) => item.id)).not.toContain(apexManagerId);
    const agentDirectory = await request(app).get('/api/v1/tasks/assignees').set('Authorization', `Bearer ${horizonAgentToken}`);
    expect(agentDirectory.status).toBe(403);
  });

  it('PATCH /api/v1/tasks/:id/assign and /complete should reassign and complete task', async () => {
    const edit = await request(app).patch(`/api/v1/tasks/${createdTaskId}`)
      .set('Authorization', `Bearer ${horizonAgentToken}`).send({ title: 'Revised floor plan follow-up', priority: 'LOW' });
    expect(edit.status).toBe(200);
    expect(edit.body.data).toMatchObject({ title: 'Revised floor plan follow-up', priority: 'LOW' });
    const unauthorizedAssignment = await request(app).patch(`/api/v1/tasks/${createdTaskId}/assign`)
      .set('Authorization', `Bearer ${horizonAgentToken}`).send({ assignedToId: horizonAgentBId });
    expect(unauthorizedAssignment.status).toBe(403);
    const wrongTenant = await request(app).patch(`/api/v1/tasks/${createdTaskId}/assign`)
      .set('Authorization', `Bearer ${horizonManagerToken}`).send({ assignedToId: apexManagerId });
    expect(wrongTenant.status).toBe(400);
    const assignRes = await request(app)
      .patch(`/api/v1/tasks/${createdTaskId}/assign`)
      .set('Authorization', `Bearer ${horizonManagerToken}`)
      .send({ assignedToId: horizonAgentBId });
    expect(assignRes.status).toBe(200);
    expect(assignRes.body.data.assignedToId).toBe(horizonAgentBId);

    const [agentList, unauthorizedRead, unauthorizedEdit, unauthorizedCompletion] = await Promise.all([
      request(app).get('/api/v1/tasks').query({ assignedToId: horizonAgentBId }).set('Authorization', `Bearer ${horizonAgentToken}`),
      request(app).get(`/api/v1/tasks/${createdTaskId}`).set('Authorization', `Bearer ${horizonAgentToken}`),
      request(app).patch(`/api/v1/tasks/${createdTaskId}`).set('Authorization', `Bearer ${horizonAgentToken}`).send({ title: 'Forbidden edit' }),
      request(app).patch(`/api/v1/tasks/${createdTaskId}/complete`).set('Authorization', `Bearer ${horizonAgentToken}`),
    ]);
    expect(agentList.status).toBe(200);
    expect(agentList.body.pagination.total).toBe(0);
    expect([unauthorizedRead.status, unauthorizedEdit.status, unauthorizedCompletion.status]).toEqual([404, 404, 404]);
    const completeRes = await request(app)
      .patch(`/api/v1/tasks/${createdTaskId}/complete`)
      .set('Authorization', `Bearer ${horizonAgentBToken}`);
    expect(completeRes.status).toBe(200);
    expect(completeRes.body.data.status).toBe('COMPLETED');
    expect(completeRes.body.data.completedAt).toBeTruthy();
  });

  it('rejects agent task creation and invalid manager input', async () => {
    const input = { leadId: horizonLeadId, title: 'Follow-up', dueAt: 'invalid-date' };
    const agent = await request(app).post('/api/v1/tasks').set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({ ...input, dueAt: new Date().toISOString() });
    expect(agent.status).toBe(403);
    const manager = await request(app).post('/api/v1/tasks').set('Authorization', `Bearer ${horizonManagerToken}`).send(input);
    expect(manager.status).toBe(400);
  });

  it('DELETE /api/v1/tasks/:id should be forbidden for AGENT and allowed for MANAGER', async () => {
    const agentRes = await request(app)
      .delete(`/api/v1/tasks/${createdTaskId}`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    expect(agentRes.status).toBe(403);

    const managerRes = await request(app)
      .delete(`/api/v1/tasks/${createdTaskId}`)
      .set('Authorization', `Bearer ${horizonManagerToken}`);
    expect(managerRes.status).toBe(200);
    createdTaskId = '';
  });
});
