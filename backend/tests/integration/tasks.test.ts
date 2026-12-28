import request from 'supertest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/config/prisma';

describe('Tasks Management & Tenant Isolation APIs', () => {
  const app = createApp();
  let horizonManagerToken = '';
  let horizonAgentToken = '';
  let apexManagerToken = '';
  let horizonLeadId = '';
  let horizonAgentBId = '';
  let createdTaskId = '';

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

    const leadsRes = await request(app)
      .get('/api/v1/leads?search=Priya')
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    horizonLeadId = leadsRes.body.data[0].id;

    const agentB = await prisma.user.findUnique({ where: { email: 'agent.b@horizon.test' } });
    horizonAgentBId = agentB!.id;
  });

  afterAll(async () => {
    if (createdTaskId) {
      await prisma.task.deleteMany({ where: { id: createdTaskId } });
    }
    await prisma.$disconnect();
  });

  it('POST /api/v1/tasks should create a task and log an activity on the lead', async () => {
    const dueAt = new Date(Date.now() + 48 * 3600 * 1000).toISOString();
    const res = await request(app)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({
        leadId: horizonLeadId,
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
    const overdueRes = await request(app)
      .get('/api/v1/tasks?filter=overdue')
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    expect(overdueRes.status).toBe(200);
    expect(overdueRes.body.data.length).toBeGreaterThanOrEqual(1);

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

  it('PATCH /api/v1/tasks/:id/assign and /complete should reassign and complete task', async () => {
    const assignRes = await request(app)
      .patch(`/api/v1/tasks/${createdTaskId}/assign`)
      .set('Authorization', `Bearer ${horizonManagerToken}`)
      .send({ assignedToId: horizonAgentBId });
    expect(assignRes.status).toBe(200);
    expect(assignRes.body.data.assignedToId).toBe(horizonAgentBId);

    const completeRes = await request(app)
      .patch(`/api/v1/tasks/${createdTaskId}/complete`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    expect(completeRes.status).toBe(200);
    expect(completeRes.body.data.status).toBe('COMPLETED');
    expect(completeRes.body.data.completedAt).toBeTruthy();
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
