import { randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../../src/app';
import { env } from '../../src/config/env';
import { prisma } from '../../src/config/prisma';

describe('Workspace settings and agent management', () => {
  const app = createApp();
  const suffix = randomUUID().slice(0, 12);
  const password = 'Synthetic-test-password';
  const organizationIds: string[] = [];
  let managerToken = '';
  let otherManagerToken = '';
  let managerId = '';
  let primaryOrganizationId = '';
  let otherOrganizationId = '';
  const primaryManagerEmail = `settings-manager-${suffix}@example.test`;
  const otherManagerEmail = `settings-other-${suffix}@example.test`;
  const agentEmail = (label: string) => `settings-${label}-${suffix}@example.test`;
  const bearer = (token: string) => `Bearer ${token}`;
  const login = (email: string, suppliedPassword = password) =>
    request(app).post('/api/v1/auth/login').send({ email, password: suppliedPassword });
  const create = (label: string, token = managerToken) =>
    request(app).post('/api/v1/settings/users').set('Authorization', bearer(token))
      .send({ name: 'Test Agent', email: agentEmail(label), password });

  beforeAll(async () => {
    const register = async (email: string, organizationName: string) => {
      const result = await request(app).post('/api/v1/auth/register')
        .send({ name: 'Test Manager', email, password, organizationName, role: 'AGENT' });
      if (result.body.data?.organization?.id) organizationIds.push(result.body.data.organization.id);
      expect(result.status).toBe(201);
      expect(result.body.data.user.role).toBe('MANAGER');
      return result.body.data;
    };
    const [primary, other] = await Promise.all([
      register(primaryManagerEmail, `Settings Test ${suffix}`),
      register(otherManagerEmail, `Other Settings Test ${suffix}`),
    ]);
    primaryOrganizationId = primary.organization.id;
    otherOrganizationId = other.organization.id;
    managerId = primary.user.id;
    managerToken = primary.accessToken;
    otherManagerToken = other.accessToken;
  });

  afterAll(async () => {
    if (organizationIds.length) await prisma.organization.deleteMany({ where: { id: { in: organizationIds } } });
    await prisma.$disconnect();
  });

  it('keeps registration and login manager-only at organization creation and updates only supported workspace fields', async () => {
    const session = await login(primaryManagerEmail);
    expect(session.status).toBe(200);
    expect(session.body.data.user.role).toBe('MANAGER');
    managerToken = session.body.data.accessToken;
    const update = await request(app).patch('/api/v1/settings/workspace').set('Authorization', bearer(managerToken))
      .send({ name: 'Updated Test Workspace', timezone: 'America/New_York', currency: 'usd' });
    expect(update.status).toBe(200);
    expect(update.body.data).toMatchObject({ id: primaryOrganizationId, name: 'Updated Test Workspace', timezone: 'America/New_York', currency: 'USD' });
    const me = await request(app).get('/api/v1/auth/me').set('Authorization', bearer(managerToken));
    expect(me.body.data.organization).toEqual(update.body.data);
    const outside = await request(app).patch('/api/v1/settings/workspace').set('Authorization', bearer(managerToken))
      .send({ organizationId: otherOrganizationId, name: 'Attempted override' });
    expect(outside.status).toBe(400);
    const invalid = await request(app).patch('/api/v1/settings/workspace').set('Authorization', bearer(managerToken))
      .send({ timezone: 'Invalid/Zone', currency: 'ZZZ' });
    expect(invalid.status).toBe(400);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: otherOrganizationId }, select: { name: true } })).name)
      .toBe(`Other Settings Test ${suffix}`);
  });

  it('creates an AGENT using bcrypt and the account can log in', async () => {
    const result = await create('login');
    expect(result.status).toBe(201);
    expect(result.body.data).toMatchObject({ name: 'Test Agent', email: agentEmail('login'), role: 'AGENT', isActive: true });
    expect(Object.keys(result.body.data).sort()).toEqual(['createdAt', 'email', 'id', 'isActive', 'name', 'role']);
    const stored = await prisma.user.findUniqueOrThrow({
      where: { id: result.body.data.id }, select: { organizationId: true, passwordHash: true },
    });
    expect(stored.organizationId).toBe(primaryOrganizationId);
    expect(stored.passwordHash).not.toBe(password);
    expect(await bcrypt.compare(password, stored.passwordHash)).toBe(true);
    const session = await login(agentEmail('login'));
    expect(session.status).toBe(200);
    expect(session.body.data.user).toMatchObject({ id: result.body.data.id, role: 'AGENT', organizationId: primaryOrganizationId });
  });

  it('scopes team listings to the authenticated manager’s organization without exposing credentials', async () => {
    const local = await create('own');
    const outside = await create('outside-list', otherManagerToken);
    expect([local.status, outside.status]).toEqual([201, 201]);
    const list = await request(app).get('/api/v1/settings/users').set('Authorization', bearer(managerToken));
    expect(list.status).toBe(200);
    expect(list.body.data.map((user: { id: string }) => user.id)).toEqual(expect.arrayContaining([managerId, local.body.data.id]));
    expect(list.body.data.map((user: { id: string }) => user.id)).not.toContain(outside.body.data.id);
    for (const user of list.body.data) {
      expect(user).not.toHaveProperty('passwordHash');
      expect(user).not.toHaveProperty('refreshTokenHash');
    }
  });

  it('blocks agents from creating users or using manager-only settings endpoints', async () => {
    expect((await create('restricted')).status).toBe(201);
    const session = await login(agentEmail('restricted'));
    expect(session.status).toBe(200);
    const token = session.body.data.accessToken;
    const id = session.body.data.user.id;
    const results = await Promise.all([
      create('forbidden', token),
      request(app).post('/api/v1/settings/users').set('Authorization', bearer(token))
        .send({ name: 'Unauthorized Manager', email: agentEmail('elevated'), password, role: 'MANAGER' }),
      request(app).get('/api/v1/settings/users').set('Authorization', bearer(token)),
      request(app).patch('/api/v1/settings/workspace').set('Authorization', bearer(token)).send({ name: 'Forbidden' }),
      request(app).patch(`/api/v1/settings/users/${id}`).set('Authorization', bearer(token)).send({ name: 'Forbidden' }),
      request(app).patch(`/api/v1/settings/users/${id}/status`).set('Authorization', bearer(token)).send({ isActive: false }),
    ]);
    expect(results.every((result) => result.status === 403)).toBe(true);
    expect((await request(app).get('/api/v1/auth/me').set('Authorization', bearer(token))).status).toBe(200);
  });

  it('returns only the signed-in agent profile and workspace, regardless of query parameters', async () => {
    const created = await create('profile');
    const outside = await create('profile-outside', otherManagerToken);
    const session = await login(agentEmail('profile'));
    expect([created.status, outside.status, session.status]).toEqual([201, 201, 200]);

    const me = await request(app).get('/api/v1/auth/me').set('Authorization', bearer(session.body.data.accessToken))
      .query({ userId: outside.body.data.id, organizationId: otherOrganizationId });
    expect(me.status).toBe(200);
    expect(me.body.data).toMatchObject({
      id: created.body.data.id, name: 'Test Agent', email: agentEmail('profile'), role: 'AGENT',
      organizationId: primaryOrganizationId, organization: session.body.data.organization,
    });
    expect(me.body.data).not.toHaveProperty('passwordHash');
    expect(me.body.data).not.toHaveProperty('refreshTokenHash');
  });

  it('requires authentication and validates the current and new passwords without changing credentials', async () => {
    expect((await create('invalid-password')).status).toBe(201);
    const session = await login(agentEmail('invalid-password'));
    expect(session.status).toBe(200);
    const token = session.body.data.accessToken;
    const payload = { currentPassword: password, newPassword: 'New-test-password' };
    const change = (body: object, accessToken = token) => request(app).patch('/api/v1/settings/password')
      .set('Authorization', bearer(accessToken)).send(body);

    expect((await request(app).patch('/api/v1/settings/password').send(payload)).status).toBe(401);
    expect((await change({ ...payload, currentPassword: 'incorrect-password' }, managerToken)).body.error.code)
      .toBe('INCORRECT_CURRENT_PASSWORD');
    const incorrect = await change({ ...payload, currentPassword: 'incorrect-password' });
    expect(incorrect.status).toBe(400);
    expect(incorrect.body.error.code).toBe('INCORRECT_CURRENT_PASSWORD');
    for (const invalid of [
      { newPassword: payload.newPassword },
      { ...payload, newPassword: 'short' },
      { ...payload, newPassword: 'ø'.repeat(37) },
      { ...payload, newPassword: password },
      { ...payload, organizationId: otherOrganizationId },
      { ...payload, userId: managerId },
      { ...payload, role: 'MANAGER' },
    ]) {
      const result = await change(invalid);
      expect(result.status).toBe(400);
      expect(result.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect((await request(app).get('/api/v1/auth/me').set('Authorization', bearer(token))).status).toBe(200);
    expect((await login(agentEmail('invalid-password'))).status).toBe(200);
  });

  it('hashes the new password for the authenticated agent only and revokes the old session', async () => {
    const created = await create('password-change');
    const outside = await create('password-other', otherManagerToken);
    const session = await login(agentEmail('password-change'));
    expect([created.status, outside.status, session.status]).toEqual([201, 201, 200]);
    const { accessToken, refreshToken } = session.body.data;
    const newPassword = 'New-test-password';

    const response = await request(app).patch('/api/v1/settings/password').set('Authorization', bearer(accessToken))
      .send({ currentPassword: password, newPassword });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true, data: null });
    const stored = await prisma.user.findUniqueOrThrow({
      where: { id: created.body.data.id }, select: { passwordHash: true, refreshTokenHash: true, organizationId: true, role: true },
    });
    expect(stored).toMatchObject({ refreshTokenHash: null, organizationId: primaryOrganizationId, role: 'AGENT' });
    expect(await bcrypt.compare(newPassword, stored.passwordHash)).toBe(true);
    expect(await bcrypt.compare(password, stored.passwordHash)).toBe(false);
    expect((await request(app).get('/api/v1/auth/me').set('Authorization', bearer(accessToken))).status).toBe(401);
    expect((await request(app).post('/api/v1/auth/refresh').send({ refreshToken })).status).toBe(401);
    expect((await login(agentEmail('password-change'))).status).toBe(401);
    expect((await login(agentEmail('password-change'), newPassword)).status).toBe(200);
    expect((await login(agentEmail('password-other'), newPassword)).status).toBe(401);
    expect((await login(agentEmail('password-other'))).status).toBe(200);
  });

  it('rejects identity overrides and duplicate logins, including across workspaces', async () => {
    const elevated = await request(app).post('/api/v1/settings/users').set('Authorization', bearer(managerToken))
      .send({ name: 'Test Agent', email: agentEmail('role'), password, role: 'MANAGER', organizationId: otherOrganizationId });
    expect(elevated.status).toBe(400);
    const long = await request(app).post('/api/v1/settings/users').set('Authorization', bearer(managerToken))
      .send({ name: 'Test Agent', email: agentEmail('toolong'), password: 'ø'.repeat(37) });
    expect(long.status).toBe(400);
    expect((await create('duplicate')).status).toBe(201);
    const duplicate = await request(app).post('/api/v1/settings/users').set('Authorization', bearer(otherManagerToken))
      .send({ name: 'Test Agent', email: agentEmail('duplicate').toUpperCase(), password });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toEqual({ code: 'EMAIL_EXISTS', message: 'Email is already registered' });
  });

  it('edits only local agents and rejects attempts to manage managers or cross-tenant accounts', async () => {
    const local = await create('edit');
    const outside = await create('outside-edit', otherManagerToken);
    expect([local.status, outside.status]).toEqual([201, 201]);
    const id = local.body.data.id;
    const updated = await request(app).patch(`/api/v1/settings/users/${id}`).set('Authorization', bearer(managerToken))
      .send({ name: 'Renamed Agent', email: agentEmail('renamed').toUpperCase() });
    expect(updated.status).toBe(200);
    expect(updated.body.data).toMatchObject({ id, name: 'Renamed Agent', email: agentEmail('renamed'), role: 'AGENT' });
    const duplicate = await request(app).patch(`/api/v1/settings/users/${id}`).set('Authorization', bearer(managerToken))
      .send({ email: outside.body.data.email });
    expect(duplicate.status).toBe(409);
    for (const target of [managerId, outside.body.data.id]) {
      const profile = await request(app).patch(`/api/v1/settings/users/${target}`).set('Authorization', bearer(managerToken)).send({ name: 'Attempt' });
      const status = await request(app).patch(`/api/v1/settings/users/${target}/status`).set('Authorization', bearer(managerToken)).send({ isActive: false });
      expect([profile.status, status.status]).toEqual([404, 404]);
    }
  });

  it('blocks existing access and refresh tokens when an agent is deactivated and restores sign-in upon activation', async () => {
    const result = await create('deactivate');
    expect(result.status).toBe(201);
    const id = result.body.data.id;
    const session = await login(agentEmail('deactivate'));
    expect(session.status).toBe(200);
    const setStatus = (isActive: boolean) => request(app).patch(`/api/v1/settings/users/${id}/status`)
      .set('Authorization', bearer(managerToken)).send({ isActive });
    const off = await setStatus(false);
    expect(off.body.data.isActive).toBe(false);
    expect((await request(app).get('/api/v1/auth/me').set('Authorization', bearer(session.body.data.accessToken))).status).toBe(401);
    expect((await request(app).post('/api/v1/auth/refresh').send({ refreshToken: session.body.data.refreshToken })).status).toBe(401);
    expect((await login(agentEmail('deactivate'))).status).toBe(401);
    expect((await setStatus(true)).body.data.isActive).toBe(true);
    expect((await request(app).get('/api/v1/auth/me').set('Authorization', bearer(session.body.data.accessToken))).status).toBe(401);
    expect((await login(agentEmail('deactivate'))).status).toBe(200);
    expect((await request(app).get('/api/v1/auth/me').set('Authorization', bearer(session.body.data.accessToken))).status).toBe(401);
    expect((await request(app).post('/api/v1/auth/refresh').send({ refreshToken: session.body.data.refreshToken })).status).toBe(401);
  });

  it('keeps an existing legacy session working and upgrades it on refresh', async () => {
    const created = await create('legacy');
    expect(created.status).toBe(201);
    const userId = created.body.data.id;
    const claims = { userId, organizationId: primaryOrganizationId, role: 'AGENT', email: agentEmail('legacy') };
    const oldAccessToken = jwt.sign({ ...claims, type: 'access' }, env.JWT_ACCESS_SECRET, { expiresIn: '5m' });
    const oldRefreshToken = jwt.sign({ ...claims, type: 'refresh' }, env.JWT_REFRESH_SECRET, { expiresIn: '5m' });
    await prisma.user.update({
      where: { id: userId, organizationId: primaryOrganizationId },
      data: { refreshTokenHash: await bcrypt.hash(oldRefreshToken, 10) },
    });
    expect((await request(app).get('/api/v1/auth/me').set('Authorization', bearer(oldAccessToken))).status).toBe(200);
    const refreshed = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: oldRefreshToken });
    expect(refreshed.status).toBe(200);
    expect((await request(app).get('/api/v1/auth/me').set('Authorization', bearer(refreshed.body.data.accessToken))).status).toBe(200);
    expect((await request(app).post('/api/v1/auth/refresh').send({ refreshToken: oldRefreshToken })).status).toBe(401);
  });

  it('lets a manager reset a local agent password after confirming their own password', async () => {
    const local = await create('reset-local');
    const outside = await create('reset-outside', otherManagerToken);
    const session = await login(agentEmail('reset-local'));
    expect([local.status, outside.status, session.status]).toEqual([201, 201, 200]);
    const { accessToken, refreshToken } = session.body.data;
    const payload = { currentPassword: password, newPassword: 'New-agent-password' };
    const reset = (id: string, body = payload, token = managerToken) => request(app).patch(`/api/v1/settings/users/${id}/password`)
      .set('Authorization', bearer(token)).send(body);

    expect((await reset(local.body.data.id, payload, accessToken)).status).toBe(403);
    expect((await reset(local.body.data.id, { ...payload, currentPassword: 'incorrect-password' })).body.error.code)
      .toBe('INCORRECT_CURRENT_PASSWORD');
    expect((await reset(local.body.data.id, { ...payload, newPassword: 'short' })).status).toBe(400);
    expect((await reset(outside.body.data.id)).status).toBe(404);
    expect((await reset(managerId)).status).toBe(404);
    const response = await reset(local.body.data.id);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true, data: null });
    expect((await request(app).get('/api/v1/auth/me').set('Authorization', bearer(accessToken))).status).toBe(401);
    expect((await request(app).get('/api/v1/auth/me').set('Authorization', bearer(managerToken))).status).toBe(200);
    expect((await request(app).post('/api/v1/auth/refresh').send({ refreshToken })).status).toBe(401);
    expect((await login(agentEmail('reset-local'))).status).toBe(401);
    expect((await login(agentEmail('reset-local'), payload.newPassword)).status).toBe(200);
    expect((await login(agentEmail('reset-outside'))).status).toBe(200);
  });

  it('lets a manager change their own password and revokes their session', async () => {
    const session = await login(primaryManagerEmail);
    expect(session.status).toBe(200);
    const { accessToken, refreshToken } = session.body.data;
    const newPassword = 'New-manager-password';
    const response = await request(app).patch('/api/v1/settings/password').set('Authorization', bearer(accessToken))
      .send({ currentPassword: password, newPassword });

    expect(response.status).toBe(200);
    expect((await request(app).get('/api/v1/auth/me').set('Authorization', bearer(accessToken))).status).toBe(401);
    expect((await request(app).post('/api/v1/auth/refresh').send({ refreshToken })).status).toBe(401);
    expect((await login(primaryManagerEmail)).status).toBe(401);
    expect((await login(primaryManagerEmail, newPassword)).status).toBe(200);
  });
});
