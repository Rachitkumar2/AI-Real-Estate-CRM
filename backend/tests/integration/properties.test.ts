import request from 'supertest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/config/prisma';

describe('Property Management & Matching APIs', () => {
  const app = createApp();
  let horizonManagerToken = '';
  let horizonAgentToken = '';
  let apexManagerToken = '';
  let createdPropertyId = '';
  let horizonLeadId = '';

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
  });

  afterAll(async () => {
    if (createdPropertyId) {
      await prisma.leadProperty.deleteMany({ where: { propertyId: createdPropertyId } });
      await prisma.property.deleteMany({ where: { id: createdPropertyId } });
    }
    await prisma.$disconnect();
  });

  it('POST /api/v1/properties should create a new property in the organization', async () => {
    const res = await request(app)
      .post('/api/v1/properties')
      .set('Authorization', `Bearer ${horizonManagerToken}`)
      .send({
        projectName: 'Alpine Heights',
        title: '3 BHK Mountain View Apartment',
        location: 'Rajpur Road, Dehradun',
        propertyType: 'APARTMENT',
        price: 8700000,
        currency: 'INR',
        sizeSqFt: 1680,
        bedrooms: 3,
        availability: 'AVAILABLE',
      });

    expect(res.status).toBe(201);
    expect(res.body.data.projectName).toBe('Alpine Heights');
    createdPropertyId = res.body.data.id;
  });

  it('GET /api/v1/properties/:id from another organization should return 404', async () => {
    const res = await request(app)
      .get(`/api/v1/properties/${createdPropertyId}`)
      .set('Authorization', `Bearer ${apexManagerToken}`);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('PROPERTY_NOT_FOUND');
  });

  it('GET /api/v1/properties/match/:leadId should return matching inventory with reasons', async () => {
    const res = await request(app)
      .get(`/api/v1/properties/match/${horizonLeadId}`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.matches.length).toBeGreaterThan(0);
    expect(res.body.data.matches[0].matchScore).toBeGreaterThanOrEqual(80);
    expect(Array.isArray(res.body.data.matches[0].reasons)).toBe(true);

    const strict = await request(app).get(`/api/v1/properties/match/${horizonLeadId}?requirementsOnly=true`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    expect(strict.status).toBe(200);
    const properties = strict.body.data.matches.map((match: { property: { id: string } }) => match.property);
    expect(properties.map(({ id }: { id: string }) => id)).toContain(createdPropertyId);
    for (const property of properties) {
      expect(property).toMatchObject({ availability: 'AVAILABLE', propertyType: 'APARTMENT', currency: 'INR' });
      expect(property.location).toMatch(/Rajpur Road/i);
      expect(property.location).toMatch(/Dehradun/i);
      expect(Number(property.price)).toBeGreaterThanOrEqual(Number(strict.body.data.lead.minBudget));
      expect(Number(property.price)).toBeLessThanOrEqual(Number(strict.body.data.lead.maxBudget));
    }
    expect(properties.length).toBeLessThan(res.body.data.matches.length);
  });

  it('POST /api/v1/leads/:id/properties and DELETE should link/unlink property and log activity', async () => {
    const linkRes = await request(app)
      .post(`/api/v1/leads/${horizonLeadId}/properties`)
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({
        propertyId: createdPropertyId,
        status: 'SHORTLISTED',
        matchScore: 98,
        matchReason: 'Exact 3 BHK Rajpur Road match',
      });

    expect(linkRes.status).toBe(201);
    expect(linkRes.body.data.property.id).toBe(createdPropertyId);

    const listRes = await request(app)
      .get(`/api/v1/leads/${horizonLeadId}/properties`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.some((p: any) => p.propertyId === createdPropertyId)).toBe(true);

    const unlinkRes = await request(app)
      .delete(`/api/v1/leads/${horizonLeadId}/properties/${createdPropertyId}`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    expect(unlinkRes.status).toBe(200);
  });

  it('DELETE /api/v1/properties/:id should be forbidden for AGENT and allowed for MANAGER', async () => {
    const agentRes = await request(app)
      .delete(`/api/v1/properties/${createdPropertyId}`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    expect(agentRes.status).toBe(403);

    const managerRes = await request(app)
      .delete(`/api/v1/properties/${createdPropertyId}`)
      .set('Authorization', `Bearer ${horizonManagerToken}`);
    expect(managerRes.status).toBe(200);
    createdPropertyId = '';
  });
});
