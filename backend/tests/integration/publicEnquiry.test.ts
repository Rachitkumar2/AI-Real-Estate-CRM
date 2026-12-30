import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../../src/app';
import { env } from '../../src/config/env';
import { prisma } from '../../src/config/prisma';

describe('Public property enquiries', () => {
  const app = createApp();
  const identifier = `public-${randomUUID().slice(0, 8)}`;
  const previousRoutes = env.PUBLIC_ENQUIRY_ROUTES;
  let organizationId = '';

  beforeAll(async () => {
    const org = await prisma.organization.create({ data: { name: `Public enquiry ${randomUUID()}`, slug: `public-${randomUUID()}` } });
    organizationId = org.id;
    env.PUBLIC_ENQUIRY_ROUTES = JSON.stringify({ [identifier]: organizationId });
  });
  afterAll(async () => {
    env.PUBLIC_ENQUIRY_ROUTES = previousRoutes;
    if (organizationId) await prisma.organization.delete({ where: { id: organizationId } });
  });

  const payload = (overrides: Record<string, unknown> = {}) => ({
    fullName: 'Public Buyer', phone: '+1 (202) 555-0102', email: 'PUBLIC.BUYER@example.test',
    location: 'Fixture City', propertyType: 'APARTMENT', minBudget: 100000, maxBudget: 200000,
    message: 'Looking for a sunny two bedroom home.', consent: true, ...overrides,
  });

  it('creates a normalized lead inside only the configured tenant', async () => {
    const response = await request(app).post(`/api/v1/public/enquiries/${identifier}`).send(payload({ property: 'Maple House' }));
    expect(response.status).toBe(202);
    expect(response.body).toEqual({ success: true });
    const lead = await prisma.lead.findFirst({ where: { organizationId, email: 'public.buyer@example.test' } });
    expect(lead).toMatchObject({ phone: '+12025550102', source: 'PUBLIC_ENQUIRY', ownerId: null, consentEmail: true, consentCall: true, consentSms: false, consentWhatsApp: false });
    expect(lead?.preferences).toEqual({ propertyInterest: 'Maple House' });
    expect(await prisma.consentHistory.count({ where: { leadId: lead?.id, allowed: true } })).toBe(2);
    expect(await prisma.lead.count({ where: { email: 'public.buyer@example.test', organizationId: { not: organizationId } } })).toBe(0);
  });

  it('rejects invalid fields and arbitrary workspace fields', async () => {
    const invalid = await request(app).post(`/api/v1/public/enquiries/${identifier}`).send(payload({ maxBudget: 1 }));
    const ownership = await request(app).post(`/api/v1/public/enquiries/${identifier}`).send(payload({ organizationId: randomUUID() }));
    expect(invalid.status).toBe(400);
    expect(ownership.status).toBe(400);
  });

  it('returns success for a retry and flags contact matches without exposing or adopting an existing lead', async () => {
    const repeated = payload({ phone: '+12025550103', email: 'repeat@example.test' });
    const first = await request(app).post(`/api/v1/public/enquiries/${identifier}`).send(repeated);
    const retry = await request(app).post(`/api/v1/public/enquiries/${identifier}`).send(repeated);
    expect(first.status).toBe(202);
    expect(retry.status).toBe(202);
    expect(await prisma.lead.count({ where: { organizationId, email: 'repeat@example.test' } })).toBe(1);

    await prisma.lead.create({ data: { organizationId, fullName: 'Existing Buyer', phone: '+12025550104', email: 'old@example.test' } });
    await prisma.lead.create({ data: { organizationId, fullName: 'Other Buyer', phone: '+12025550105', email: 'new@example.test' } });
    const matching = await request(app).post(`/api/v1/public/enquiries/${identifier}`).send(payload({
      phone: '+12025550104', email: 'new@example.test', message: 'Potential contact match.',
    }));
    const submitted = await prisma.lead.findFirst({ where: { organizationId, email: 'new@example.test', source: 'PUBLIC_ENQUIRY' } });
    expect(matching.status).toBe(202);
    expect(submitted?.isDuplicateFlagged).toBe(true);
    expect(submitted?.ownerId).toBeNull();
    const note = await prisma.activity.findFirst({ where: { leadId: submitted?.id, title: 'Public property enquiry' } });
    expect(note?.metadata).toMatchObject({ possibleDuplicateLeadIds: expect.arrayContaining([expect.any(String), expect.any(String)]) });
  });

  it('rate limits submissions and does not resolve unconfigured tenant identifiers', async () => {
    const unknown = await request(app).post('/api/v1/public/enquiries/unconfigured-workspace').send(payload());
    expect(unknown.status).toBe(404);
    const spam = await request(app).post(`/api/v1/public/enquiries/${identifier}`).send(payload({ email: 'spam@example.test', website: 'spam' }));
    expect(spam.status).toBe(202);
    expect(await prisma.lead.count({ where: { organizationId, email: 'spam@example.test' } })).toBe(0);
    const responses = await Promise.all(Array.from({ length: 9 }, (_, index) => request(app)
      .post(`/api/v1/public/enquiries/${identifier}`).set('X-Forwarded-For', `192.0.2.${index + 1}`)
      .send(payload({ email: `limited-${index}@example.test` }))));
    expect(responses.some((response) => response.status === 429)).toBe(true);
  });
});
