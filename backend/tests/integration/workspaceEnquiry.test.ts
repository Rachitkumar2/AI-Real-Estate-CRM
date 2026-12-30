import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../../src/app';
import { env } from '../../src/config/env';
import { prisma } from '../../src/config/prisma';

describe('Workspace enquiry links and external intake', () => {
  const app = createApp();
  const runId = randomUUID();
  const originalRoutes = env.PUBLIC_ENQUIRY_ROUTES;
  const workspaceIds: string[] = [];
  const password = 'Fixture@123';
  const linkPath = '/api/v1/leads/enquiry-link';
  let manager: string;
  let agent: string;
  let otherManager: string;

  beforeAll(async () => {
    env.PUBLIC_ENQUIRY_ROUTES = '{}';
    const register = async (suffix: string) => {
      const response = await request(app).post('/api/v1/auth/register').send({
        organizationName: `Enquiry ${runId.slice(0, 10)} ${suffix}`,
        name: 'Fixture Manager', email: `manager-${suffix}-${runId}@example.test`, password,
      });
      expect(response.status).toBe(201);
      workspaceIds.push(response.body.data.organization.id);
      return `Bearer ${response.body.data.accessToken}`;
    };
    manager = await register('one');
    otherManager = await register('two');

    const email = `agent-${runId}@example.test`;
    const setup = await request(app).post('/api/v1/settings/users').set('Authorization', manager)
      .send({ name: 'Fixture Agent', email, password });
    expect(setup.status).toBe(201);
    const login = await request(app).post('/api/v1/auth/login').send({ email, password });
    expect(login.status).toBe(200);
    agent = `Bearer ${login.body.data.accessToken}`;
  });

  afterAll(async () => {
    env.PUBLIC_ENQUIRY_ROUTES = originalRoutes;
    if (workspaceIds.length) await prisma.organization.deleteMany({ where: { id: { in: workspaceIds } } });
    await prisma.$disconnect();
  });

  it('enables a stable workspace link only for managers and accepts anonymous enquiries', async () => {
    expect((await request(app).get(linkPath)).status).toBe(401);
    expect((await request(app).get(linkPath).set('Authorization', agent)).body.data).toEqual({ identifier: null });
    expect((await request(app).post(linkPath).set('Authorization', agent)).status).toBe(403);

    const [first, concurrent] = await Promise.all([
      request(app).post(linkPath).set('Authorization', manager).send({ organizationId: workspaceIds[1] }),
      request(app).post(linkPath).set('Authorization', manager),
    ]);
    expect(first.status).toBe(200);
    expect(concurrent.body).toEqual(first.body);
    const { identifier } = first.body.data;
    expect(identifier).toMatch(/^enquiry-[a-f0-9]{36}$/);
    expect((await request(app).get(linkPath).set('Authorization', agent)).body.data).toEqual({ identifier });
    expect((await request(app).get(linkPath).set('Authorization', otherManager)).body.data).toEqual({ identifier: null });

    const formPath = `/api/v1/public/enquiries/${identifier}`;
    expect((await request(app).get(formPath)).body).toEqual({ success: true, data: { currency: 'INR' } });
    const submitted = await request(app).post(formPath).send({
      fullName: 'Anonymous Fixture Buyer', phone: '+1 (202) 555-0154', email: `visitor-${runId}@example.test`,
      location: 'Fixture City', propertyType: 'APARTMENT', minBudget: 200000, maxBudget: 350000,
      message: 'Two bedrooms', consent: true,
    });
    expect(submitted.status).toBe(202);
    expect(await prisma.lead.findFirst({ where: { email: `visitor-${runId}@example.test` } })).toMatchObject({
      organizationId: workspaceIds[0], phone: '+12025550154', source: 'PUBLIC_ENQUIRY',
    });
  });

  it('preserves an environment alias configured for the current workspace', async () => {
    const alias = 'configured-link';
    env.PUBLIC_ENQUIRY_ROUTES = JSON.stringify({ [alias]: workspaceIds[1] });
    try {
      const response = await request(app).post(linkPath).set('Authorization', otherManager);
      expect(response.body.data).toEqual({ identifier: alias });
      expect((await request(app).get(`/api/v1/public/enquiries/${alias}`)).status).toBe(200);
    } finally {
      env.PUBLIC_ENQUIRY_ROUTES = '{}';
    }
  });

  it('ingests an authenticated external portal lead in the session workspace', async () => {
    const payload = {
      fullName: 'External Fixture Buyer', phone: '+12025550155', email: `PORTAL-${runId}@example.test`,
      source: 'PORTAL', propertyType: 'APARTMENT', location: 'Fixture City', minBudget: 300000, maxBudget: 420000,
      preferences: { externalReference: `portal-${runId}`, bedrooms: 3 },
    };
    expect((await request(app).post('/api/v1/leads').send(payload)).status).toBe(401);
    const create = () => request(app).post('/api/v1/leads').set('Authorization', manager).send(payload);
    const created = await create();
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({
      organizationId: workspaceIds[0], phone: payload.phone, email: payload.email.toLowerCase(),
      source: 'PORTAL', consentEmail: false, preferences: payload.preferences,
    });
    expect(await prisma.activity.count({ where: { leadId: created.body.data.id, organizationId: workspaceIds[0] } })).toBeGreaterThan(0);
    expect((await create()).status).toBe(409);
    expect((await request(app).get(`/api/v1/leads/${created.body.data.id}`).set('Authorization', otherManager)).status).toBe(404);
  });
});
