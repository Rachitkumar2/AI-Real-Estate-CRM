import { randomUUID } from 'node:crypto';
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

  it('permits only managers to reassign leads and records the assignment in the timeline', async () => {
    const [agent, outside] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { email: 'agent.b@horizon.test' } }),
      prisma.user.findUniqueOrThrow({ where: { email: 'agent.a@apex.test' } }),
    ]);
    const path = `/api/v1/leads/${createdLeadId}/assign`;
    const assign = (token: string, ownerId: string) => request(app).patch(path).set('Authorization', `Bearer ${token}`).send({ ownerId });
    expect((await assign(horizonAgentToken, agent.id)).status).toBe(403);
    expect((await assign(horizonManagerToken, outside.id)).status).toBe(400);
    expect((await assign(horizonManagerToken, agent.id)).body.data.ownerId).toBe(agent.id);
    expect((await assign(horizonManagerToken, agent.id)).status).toBe(200);
    const timeline = await request(app).get(`/api/v1/leads/${createdLeadId}/timeline`).set('Authorization', `Bearer ${horizonManagerToken}`);
    expect(timeline.body.data.filter(({ data }: { data: { title?: string } }) => data.title === 'Lead assigned'))
      .toEqual([expect.objectContaining({ data: expect.objectContaining({ metadata: expect.objectContaining({ ownerId: agent.id }) }) })]);
    const list = await request(app).get('/api/v1/leads').set('Authorization', `Bearer ${horizonManagerToken}`)
      .query({ ownerId: agent.id, source: 'WEBSITE', location: 'Rajpur' });
    expect(list.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: createdLeadId })]));
  });

  it('blocks legacy channel flags, audits explicit grants, and revokes consent when a phone changes', async () => {
    const auth = `Bearer ${horizonManagerToken}`;
    const path = `/api/v1/leads/${createdLeadId}`;
    await prisma.lead.update({ where: { id: createdLeadId }, data: { consentWhatsApp: true } });
    const check = () => request(app).get(`${path}/consent`).set('Authorization', auth);
    const send = () => request(app).post('/api/v1/communications/whatsapp/send').set('Authorization', auth)
      .send({ leadId: createdLeadId, body: 'Fixture message' });
    expect((await check()).body.data.WHATSAPP).toEqual({ allowed: false, updatedAt: null, source: null });
    expect((await send()).body.error.code).toBe('WHATSAPP_OPT_OUT');
    expect((await request(app).patch(`${path}/consent`).set('Authorization', auth).send({ WHATSAPP: true, EMAIL: true })).status).toBe(200);
    expect((await check()).body.data.WHATSAPP).toMatchObject({ allowed: true, updatedAt: expect.any(String) });
    expect((await request(app).patch(path).set('Authorization', auth).send({ phone: '+12025550199' })).status).toBe(200);
    expect((await check()).body.data).toMatchObject({ WHATSAPP: { allowed: false }, EMAIL: { allowed: true } });
    expect((await send()).body.error.code).toBe('WHATSAPP_OPT_OUT');
    const history = await prisma.consentHistory.findMany({ where: { leadId: createdLeadId, channel: 'WHATSAPP' }, orderBy: { createdAt: 'asc' } });
    expect(history.map(({ allowed }) => allowed)).toEqual([true, false]);
    expect(history.every(({ changedById }) => Boolean(changedById))).toBe(true);
  });

  it('records fresh email consent and exposes its history only within the workspace', async () => {
    const manager = `Bearer ${horizonManagerToken}`;
    const agent = `Bearer ${horizonAgentToken}`;
    const otherTenant = `Bearer ${apexManagerToken}`;
    const leadPath = `/api/v1/leads/${createdLeadId}`;
    const consentPath = `${leadPath}/consent`;
    const email = 'updated-consent-contact@example.test';
    const grant = { EMAIL: true, source: 'EMAIL_REPLY', expectedContact: email };
    const read = (authorization: string) => request(app).get(consentPath).set('Authorization', authorization);
    const write = (authorization: string, body: object) => request(app).patch(consentPath).set('Authorization', authorization).send(body);

    expect((await request(app).patch(leadPath).set('Authorization', manager).send({ email })).status).toBe(200);
    expect((await read(manager)).body.data.EMAIL).toMatchObject({ allowed: false, source: 'CONTACT_CHANGED' });
    expect((await request(app).get(consentPath)).status).toBe(401);
    expect((await read(otherTenant)).status).toBe(404);
    expect((await write(otherTenant, grant)).status).toBe(404);
    expect((await write(agent, { ...grant, source: 'CONTACT_CHANGED' })).status).toBe(400);
    expect((await write(agent, { ...grant, expectedContact: 'old-address@example.test' })).body.error.code).toBe('CONSENT_CONTACT_CHANGED');
    expect((await write(agent, grant)).status).toBe(200);
    expect((await write(agent, grant)).status).toBe(200);
    expect((await read(manager)).body.data.EMAIL).toMatchObject({ allowed: true, source: 'EMAIL_REPLY', updatedAt: expect.any(String) });
    expect((await write(manager, { ...grant, EMAIL: false, source: 'PHONE_CONVERSATION' })).status).toBe(200);

    const result = (await read(agent)).body.data;
    expect(result.EMAIL).toMatchObject({ allowed: false, source: 'PHONE_CONVERSATION' });
    const history = result.history.filter((entry: { channel: string }) => entry.channel === 'EMAIL').slice(0, 3);
    expect(history).toEqual([
      expect.objectContaining({ allowed: false, source: 'PHONE_CONVERSATION', createdAt: expect.any(String), actorName: expect.any(String) }),
      expect.objectContaining({ allowed: true, source: 'EMAIL_REPLY', createdAt: expect.any(String), actorName: expect.any(String) }),
      expect.objectContaining({ allowed: false, source: 'CONTACT_CHANGED', createdAt: expect.any(String), actorName: expect.any(String) }),
    ]);
    expect(history[1].actorName).not.toBe(history[0].actorName);
    expect(Date.parse(history[0].createdAt)).toBeGreaterThan(Date.parse(history[1].createdAt));
    expect(Date.parse(history[1].createdAt)).toBeGreaterThan(Date.parse(history[2].createdAt));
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

    const booked = await request(app).patch(`/api/v1/leads/${createdLeadId}/stage`)
      .set('Authorization', `Bearer ${horizonAgentToken}`).send({ stage: 'BOOKED' });
    expect(booked.status).toBe(200);
    const reason = 'Buyer selected a different location';
    const lost = await request(app).patch(`/api/v1/leads/${createdLeadId}/stage`)
      .set('Authorization', `Bearer ${horizonAgentToken}`).send({ stage: 'LOST', lostReason: reason });
    expect(lost.status).toBe(200);
    const detail = await request(app).get(`/api/v1/leads/${createdLeadId}`).set('Authorization', `Bearer ${horizonAgentToken}`);
    expect(detail.body.data).toMatchObject({ stage: 'LOST', lostReason: reason });
    const timeline = await request(app).get(`/api/v1/leads/${createdLeadId}/timeline`).set('Authorization', `Bearer ${horizonAgentToken}`);
    expect(timeline.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'STAGE_HISTORY', data: expect.objectContaining({ fromStage: 'QUALIFIED', toStage: 'BOOKED' }) }),
      expect.objectContaining({ kind: 'STAGE_HISTORY', data: expect.objectContaining({ fromStage: 'BOOKED', toStage: 'LOST', reason }) }),
    ]));
  });

  it('returns one chronological timeline with real communication fields and role-scoped work records', async () => {
    const suffix = randomUUID();
    const password = 'Timeline-fixture-password';
    const workspace = await request(app).post('/api/v1/auth/register').send({
      organizationName: `Timeline fixture ${suffix}`, name: 'Timeline Manager', email: `timeline.${suffix}@example.test`, password,
    });
    expect(workspace.status).toBe(201);
    const { organization, accessToken: managerToken } = workspace.body.data;
    const organizationId: string = organization.id;

    try {
      const createAgent = async (name: string, label: string) => {
        const email = `timeline.${label}.${suffix}@example.test`;
        const created = await request(app).post('/api/v1/settings/users')
          .set('Authorization', `Bearer ${managerToken}`).send({ name, email, password });
        expect(created.status).toBe(201);
        const session = await request(app).post('/api/v1/auth/login').send({ email, password });
        expect(session.status).toBe(200);
        return { id: created.body.data.id as string, token: session.body.data.accessToken as string };
      };
      const [assigned, unassigned, outsideAgent] = await Promise.all([
        createAgent('Timeline Assignee', 'assigned'),
        createAgent('Other Timeline Agent', 'other'),
        request(app).post('/api/v1/auth/login').send({ email: 'agent.a@apex.test', password: 'Password@123' }),
      ]);
      expect(outsideAgent.status).toBe(200);
      const [lead, property] = await Promise.all([
        prisma.lead.create({ data: { organizationId, ownerId: assigned.id, fullName: 'Timeline Lead', phone: '+12025550100' } }),
        prisma.property.create({ data: { organizationId, title: 'Timeline Apartment', projectName: 'Timeline Property',
          location: 'Fixture City', propertyType: 'APARTMENT', price: 1_000_000 } }),
      ]);
      const scope = { organizationId, leadId: lead.id };
      const oldest = new Date('2025-01-01T12:00:00Z');
      const tied = new Date('2025-01-02T12:00:00Z');
      const newest = new Date('2025-01-03T12:00:00Z');
      const [firstNoteId, secondNoteId] = [randomUUID(), randomUUID()].sort();
      const [message, call, assignedTask, unassignedTask, assignedVisit, unassignedVisit, stage] = await Promise.all([
        prisma.communication.create({ data: { ...scope, userId: assigned.id, channel: 'WHATSAPP', direction: 'OUTBOUND',
          status: 'READ', provider: 'twilio_whatsapp', providerMessageId: suffix, body: 'Timeline message', sentAt: tied, createdAt: newest } }),
        prisma.call.create({ data: { ...scope, userId: assigned.id, provider: 'exotel', direction: 'OUTBOUND', status: 'COMPLETED',
          fromNumber: '+12025550101', toNumber: lead.phone, startedAt: tied, createdAt: newest } }),
        prisma.task.create({ data: { ...scope, assignedToId: assigned.id, title: 'Assigned task', dueAt: newest, createdAt: oldest } }),
        prisma.task.create({ data: { ...scope, title: 'Unassigned task', dueAt: newest, createdAt: oldest } }),
        prisma.siteVisit.create({ data: { ...scope, assignedToId: assigned.id, propertyId: property.id, scheduledAt: newest, createdAt: oldest } }),
        prisma.siteVisit.create({ data: { ...scope, propertyId: property.id, scheduledAt: newest, createdAt: oldest } }),
        prisma.stageHistory.create({ data: { ...scope, changedById: assigned.id, fromStage: 'NEW', toStage: 'CONTACTED', createdAt: oldest } }),
      ]);
      const fallbackMessage = await prisma.communication.create({ data: { ...scope, channel: 'SMS', direction: 'INBOUND',
        status: 'RECEIVED', provider: 'twilio_sms', body: 'No sent timestamp', createdAt: oldest } });
      await prisma.activity.createMany({ data: [
        { ...scope, id: secondNoteId, type: 'NOTE', title: 'Second note', createdAt: tied },
        { ...scope, id: firstNoteId, type: 'NOTE', title: 'First note', createdAt: tied },
      ] });
      const [audit, sharedTaskAudit, sharedVisitAudit, privateTaskAudit, privateVisitAudit] = await Promise.all([
        prisma.activity.create({ data: { ...scope, type: 'WHATSAPP', title: 'Mirrored message audit',
          metadata: { providerMessageId: suffix }, createdAt: newest } }),
        prisma.activity.create({ data: { ...scope, type: 'TASK', title: 'Assigned task audit',
          metadata: { taskId: assignedTask.id }, createdAt: oldest } }),
        prisma.activity.create({ data: { ...scope, type: 'SITE_VISIT', title: 'Assigned visit audit',
          metadata: { siteVisitId: assignedVisit.id }, createdAt: oldest } }),
        prisma.activity.create({ data: { ...scope, userId: assigned.id, type: 'TASK', title: 'Unassigned task audit',
          metadata: { taskId: unassignedTask.id }, createdAt: oldest } }),
        prisma.activity.create({ data: { ...scope, userId: assigned.id, type: 'SITE_VISIT', title: 'Unassigned visit audit',
          metadata: { siteVisitId: unassignedVisit.id }, createdAt: oldest } }),
      ]);

      const timeline = (token: string) => request(app).get(`/api/v1/leads/${lead.id}/timeline`).set('Authorization', `Bearer ${token}`);
      const [manager, agent, other, repeated, outsideManager, foreignAgent] = await Promise.all([
        timeline(managerToken), timeline(assigned.token), timeline(unassigned.token), timeline(managerToken),
        timeline(apexManagerToken), timeline(outsideAgent.body.data.accessToken),
      ]);
      type Entry = { kind: string; timestamp: string; data: { id: string } };
      const recordIds = (entries: Entry[]) => entries.map(({ data }) => data.id);
      const ownWorkIds = [assignedTask.id, assignedVisit.id, sharedTaskAudit.id, sharedVisitAudit.id];
      const unassignedWorkIds = [unassignedTask.id, unassignedVisit.id, privateTaskAudit.id, privateVisitAudit.id];
      const commonIds = [message.id, fallbackMessage.id, call.id, stage.id, firstNoteId, secondNoteId];

      for (const result of [manager, agent]) {
        expect(result.status).toBe(200);
        const entries: Entry[] = result.body.data;
        expect(entries.map(({ kind }) => kind)).toEqual(expect.arrayContaining(['TASK', 'SITE_VISIT', 'ACTIVITY', 'STAGE_HISTORY']));
        const timestamps = entries.map(({ timestamp }) => Date.parse(timestamp));
        expect(timestamps).toEqual([...timestamps].sort((a, b) => b - a));
        expect(recordIds(entries.filter(({ timestamp }) => timestamp === tied.toISOString())))
          .toEqual([firstNoteId, secondNoteId, call.id, message.id]);
        expect(recordIds(entries)).not.toContain(audit.id);
        expect(entries.filter(({ data }) => data.id === message.id)).toEqual([expect.objectContaining({
          kind: 'COMMUNICATION', timestamp: tied.toISOString(), data: expect.objectContaining({
            direction: 'OUTBOUND', status: 'READ', body: message.body, user: { id: assigned.id, name: 'Timeline Assignee' },
          }),
        })]);
        expect(entries).toEqual(expect.arrayContaining([
          expect.objectContaining({ timestamp: newest.toISOString(), data: expect.objectContaining({ id: assignedVisit.id }) }),
          expect.objectContaining({ timestamp: oldest.toISOString(), data: expect.objectContaining({ id: assignedTask.id }) }),
          expect.objectContaining({ timestamp: oldest.toISOString(), data: expect.objectContaining({ id: fallbackMessage.id }) }),
        ]));
      }
      expect(recordIds(manager.body.data).sort()).toEqual([...commonIds, ...ownWorkIds, ...unassignedWorkIds].sort());
      expect(recordIds(repeated.body.data)).toEqual(recordIds(manager.body.data));
      expect(recordIds(agent.body.data).sort()).toEqual([...commonIds, ...ownWorkIds].sort());
      expect(other.status).toBe(200);
      expect(other.body.data.some((entry: { kind: string }) => ['TASK', 'SITE_VISIT'].includes(entry.kind))).toBe(false);
      expect(recordIds(other.body.data).sort()).toEqual(commonIds.sort());
      for (const result of [outsideManager, foreignAgent]) {
        expect(result.status).toBe(404);
        expect(result.body.error.code).toBe('LEAD_NOT_FOUND');
      }
    } finally {
      await prisma.organization.delete({ where: { id: organizationId } });
    }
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
