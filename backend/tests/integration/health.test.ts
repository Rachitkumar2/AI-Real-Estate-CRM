import request from 'supertest';
import { createApp } from '../../src/app';

describe('Health Check & Core Error Handling', () => {
  const app = createApp();

  it('GET /api/v1/health should return 200 OK with service metadata', async () => {
    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({
      status: 'ok',
      service: 'real-estate-crm-api',
      version: 'v1',
    });
    expect(typeof res.body.data.uptimeSeconds).toBe('number');
    expect(typeof res.body.data.timestamp).toBe('string');
  });

  it('GET /api/v1/non-existent should return 404 ROUTE_NOT_FOUND', async () => {
    const res = await request(app).get('/api/v1/non-existent');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      success: false,
      error: {
        code: 'ROUTE_NOT_FOUND',
        message: 'Route GET /api/v1/non-existent not found',
      },
    });
  });
});
