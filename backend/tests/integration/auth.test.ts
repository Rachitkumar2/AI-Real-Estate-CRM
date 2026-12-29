import request from 'supertest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/config/prisma';

describe('Authentication & Multi-Tenant Isolation APIs', () => {
  const app = createApp();
  const createdOrgIds: string[] = [];

  afterAll(async () => {
    if (createdOrgIds.length > 0) {
      await prisma.organization.deleteMany({
        where: { id: { in: createdOrgIds } },
      });
    }
    await prisma.$disconnect();
  });

  it('POST /api/v1/auth/register should create a new organization and manager user', async () => {
    const email = `test.manager.${Date.now()}@example.test`;
    const res = await request(app).post('/api/v1/auth/register').send({
      organizationName: 'Test Realty Co',
      name: 'Test Manager',
      email,
      password: 'Password@123',
      phone: '9876543210',
    });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.accessToken).toBeDefined();
    expect(res.body.data.refreshToken).toBeDefined();
    expect(res.body.data.user.role).toBe('MANAGER');

    createdOrgIds.push(res.body.data.organization.id);
  });

  it('POST /api/v1/auth/login, GET /me, POST /refresh, POST /logout should work end-to-end', async () => {
    const loginRes = await request(app).post('/api/v1/auth/login').send({
      email: 'manager@horizon.test',
      password: 'Password@123',
    });

    expect(loginRes.status).toBe(200);
    const { accessToken, refreshToken } = loginRes.body.data;

    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.email).toBe('manager@horizon.test');
    expect(meRes.body.data.organization.slug).toBe('horizon-estates');

    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken });
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.data.accessToken).toBeDefined();
    expect(refreshRes.body.data.refreshToken).toBeDefined();

    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${refreshRes.body.data.accessToken}`);
    expect(logoutRes.status).toBe(200);

    // Old/revoked refresh token should now fail
    const revokedRes = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: refreshRes.body.data.refreshToken });
    expect(revokedRes.status).toBe(401);
  });

  it('GET /api/v1/auth/me without token should return 401 UNAUTHORIZED', async () => {
    const res = await request(app).get('/api/v1/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('POST /api/v1/auth/register rejects duplicate email, invalid password, and isolates new org data', async () => {
    const dupRes = await request(app).post('/api/v1/auth/register').send({
      organizationName: 'Duplicate Org',
      name: 'Dup User',
      email: 'manager@horizon.test',
      password: 'Password@123',
    });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe('EMAIL_EXISTS');

    const badPassRes = await request(app).post('/api/v1/auth/register').send({
      organizationName: 'Short Pass Org',
      name: 'Short Pass',
      email: `short.pass.${Date.now()}@example.test`,
      password: '123',
    });
    expect(badPassRes.status).toBe(400);
    expect(badPassRes.body.error.code).toBe('VALIDATION_ERROR');

    const newEmail = `isolated.mgr.${Date.now()}@example.test`;
    const regRes = await request(app).post('/api/v1/auth/register').send({
      organizationName: 'Isolated Realty',
      name: 'Isolated Manager',
      email: newEmail,
      password: 'Password@123',
    });
    expect(regRes.status).toBe(201);
    expect(regRes.body.data.user.role).toBe('MANAGER');
    createdOrgIds.push(regRes.body.data.organization.id);

    const leadsRes = await request(app)
      .get('/api/v1/leads')
      .set('Authorization', `Bearer ${regRes.body.data.accessToken}`);
    expect(leadsRes.status).toBe(200);
    expect(leadsRes.body.data).toEqual([]);
  });
});
