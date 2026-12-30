import request from 'supertest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { geminiClient } from '../../src/ai/gemini.client';
import { AppError } from '../../src/utils/AppError';

describe('Gemini AI Intelligence & Approval Workflow APIs', () => {
  const app = createApp();
  let horizonAgentToken = '';
  let apexManagerToken = '';
  let kabirLeadId = '';
  let availablePropertyId = '';
  const createdInsightIds: string[] = [];
  const createdTaskIds: string[] = [];
  let originalKabirLocation: string | null = null;

  beforeAll(async () => {
    const [ha, am] = await Promise.all([
      request(app).post('/api/v1/auth/login').send({
        email: 'agent.a@horizon.test',
        password: 'Password@123',
      }),
      request(app).post('/api/v1/auth/login').send({
        email: 'manager@apex.test',
        password: 'Password@123',
      }),
    ]);

    horizonAgentToken = ha.body.data.accessToken;
    apexManagerToken = am.body.data.accessToken;

    const [leadsRes, propsRes] = await Promise.all([
      request(app)
        .get('/api/v1/leads?search=Kabir')
        .set('Authorization', `Bearer ${horizonAgentToken}`),
      request(app)
        .get('/api/v1/properties?availability=AVAILABLE')
        .set('Authorization', `Bearer ${horizonAgentToken}`),
    ]);

    kabirLeadId = leadsRes.body.data[0].id;
    originalKabirLocation = leadsRes.body.data[0].location;
    availablePropertyId = propsRes.body.data[0].id;
  });

  afterAll(async () => {
    if (createdTaskIds.length > 0) {
      await prisma.task.deleteMany({ where: { id: { in: createdTaskIds } } });
    }
    if (createdInsightIds.length > 0) {
      await prisma.aIInsight.deleteMany({ where: { id: { in: createdInsightIds } } });
    }
    await prisma.activity.deleteMany({
      where: {
        leadId: kabirLeadId,
        title: { in: ['AI extracted requirements applied', 'AI suggested task created'] },
        createdAt: { gte: new Date(Date.now() - 5 * 60 * 1000) },
      },
    });
    if (originalKabirLocation !== null) {
      await prisma.lead.update({
        where: { id: kabirLeadId },
        data: { location: originalKabirLocation },
      });
    }
    await prisma.$disconnect();
  });

  it('requires authentication on all AI endpoints', async () => {
    const res = await request(app).get('/api/v1/ai/insights');
    expect(res.status).toBe(401);
  });

  it('enforces tenant isolation across organizations', async () => {
    const res = await request(app)
      .post(`/api/v1/ai/leads/${kabirLeadId}/score`)
      .set('Authorization', `Bearer ${apexManagerToken}`);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('LEAD_NOT_FOUND');
  });

  it('POST /api/v1/ai/leads/:leadId/score computes deterministic heuristic score (not probability)', async () => {
    const res = await request(app)
      .post(`/api/v1/ai/leads/${kabirLeadId}/score`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);

    expect(res.status).toBe(201);
    expect(res.body.data.type).toBe('LEAD_SCORE');
    expect(res.body.data.output.score).toBeGreaterThanOrEqual(0);
    expect(res.body.data.output.score).toBeLessThanOrEqual(100);
    expect(res.body.data.output.methodologyNote).toMatch(/Not a predicted conversion probability/i);
    expect(Array.isArray(res.body.data.output.signals)).toBe(true);
    createdInsightIds.push(res.body.data.id);
  });

  it('POST /api/v1/ai/leads/:leadId/summary generates and persists grounded summary', async () => {
    const spy = jest.spyOn(geminiClient, 'generateStructuredJson').mockResolvedValueOnce({
      model: 'gemini-2.5-flash',
      data: {
        summary: 'Kabir is looking for a 3 BHK on Rajpur Road with an 80–90 lakh budget.',
        customerRequirements: ['3 BHK Apartment', 'Rajpur Road, Dehradun'],
        concernsAndObjections: [],
        commitments: ['Interested in Sunday site visit'],
        unresolvedQuestions: ['Exact Sunday time slot'],
        communicationOverview: '1 inbound Hinglish WhatsApp message.',
        recommendedNextAction: 'Confirm exact Sunday visit time.',
        referencedEventIds: ['seed-wa-003'],
      },
    });

    const res = await request(app)
      .post(`/api/v1/ai/leads/${kabirLeadId}/summary`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);

    expect(res.status).toBe(201);
    expect(res.body.data.type).toBe('SUMMARY');
    expect(res.body.data.output.referencedEventIds).toContain('seed-wa-003');
    createdInsightIds.push(res.body.data.id);
    spy.mockRestore();
  });

  it('POST /extract-requirements requires agent approval before updating Lead', async () => {
    const spy = jest.spyOn(geminiClient, 'generateStructuredJson').mockResolvedValueOnce({
      model: 'gemini-2.5-flash',
      data: {
        propertyType: { value: 'APARTMENT', sourceType: 'EXPLICIT', evidence: '3 BHK' },
        preferredLocation: { value: 'Rajpur Road, Dehradun (Verified)', sourceType: 'EXPLICIT', evidence: 'Rajpur Road' },
        minBudget: { value: 8000000, sourceType: 'EXPLICIT', evidence: '80-90 lakh' },
        maxBudget: { value: 9000000, sourceType: 'EXPLICIT', evidence: '80-90 lakh' },
        currency: { value: 'INR', sourceType: 'INFERRED', evidence: 'lakh' },
        bhk: { value: 3, sourceType: 'EXPLICIT', evidence: '3 BHK' },
        amenities: { value: [], sourceType: 'UNKNOWN', evidence: null },
        intent: { value: 'BUY', sourceType: 'INFERRED', evidence: 'chahiye' },
        timeframe: { value: 'Immediate', sourceType: 'EXPLICIT', evidence: 'Sunday visit' },
        siteVisitPreference: { value: 'Sunday', sourceType: 'EXPLICIT', evidence: 'Sunday ko site visit' },
        missingOrAmbiguousFields: ['Exact Sunday time'],
        otherRequirements: [],
      },
    });

    const extractRes = await request(app)
      .post(`/api/v1/ai/leads/${kabirLeadId}/extract-requirements`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);

    expect(extractRes.status).toBe(201);
    expect(extractRes.body.data.reviewStatus).toBe('PENDING_REVIEW');
    const insightId = extractRes.body.data.id;
    createdInsightIds.push(insightId);
    spy.mockRestore();

    // Lead should NOT be overwritten yet
    const beforeLead = await prisma.lead.findUnique({ where: { id: kabirLeadId } });
    expect(beforeLead?.location).toBe(originalKabirLocation);

    // Apply after explicit agent approval
    const applyRes = await request(app)
      .post(`/api/v1/ai/insights/${insightId}/review`)
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({ decision: 'APPLY' });

    expect(applyRes.status).toBe(200);
    expect(applyRes.body.data.insight.reviewStatus).toBe('APPLIED');
    const afterLead = await prisma.lead.findUnique({ where: { id: kabirLeadId } });
    expect(afterLead?.location).toBe('Rajpur Road, Dehradun (Verified)');
  });

  it('POST /next-action and /suggest-reply (Hinglish) return validated drafts without auto-sending', async () => {
    const spy = jest
      .spyOn(geminiClient, 'generateStructuredJson')
      .mockResolvedValueOnce({
        model: 'gemini-2.5-flash',
        data: {
          recommendedAction: 'Confirm Sunday site visit timing for Demo Residence A',
          actionType: 'CONFIRM_SITE_VISIT',
          priority: 'HIGH',
          reason: 'Lead requested Sunday visit in Hinglish message.',
          supportingSignals: ['Budget 80-90L fits inventory'],
          relatedRecordIds: [kabirLeadId],
        },
      })
      .mockResolvedValueOnce({
        model: 'gemini-2.5-flash',
        data: {
          channel: 'WHATSAPP',
          language: 'hinglish',
          subject: null,
          draftMessage: 'Namaste Kabir ji! Sunday ko 11 AM ya 4 PM site visit ke liye kaunsa time suit karega?',
          tone: 'polite',
          cautions: ['Confirm exact slot before booking'],
        },
      });

    const nextRes = await request(app)
      .post(`/api/v1/ai/leads/${kabirLeadId}/next-action`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    expect(nextRes.status).toBe(201);
    expect(nextRes.body.data.output.actionType).toBe('CONFIRM_SITE_VISIT');
    createdInsightIds.push(nextRes.body.data.id);

    const replyRes = await request(app)
      .post(`/api/v1/ai/leads/${kabirLeadId}/suggest-reply`)
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({ channel: 'WHATSAPP', language: 'hinglish' });
    expect(replyRes.status).toBe(201);
    expect(replyRes.body.data.output.language).toBe('hinglish');
    createdInsightIds.push(replyRes.body.data.id);
    spy.mockRestore();
  });

  it('POST /suggest-task flags ambiguous dates and creates Task only on APPLY with confirmed dueAt', async () => {
    const spy = jest.spyOn(geminiClient, 'generateStructuredJson').mockResolvedValueOnce({
      model: 'gemini-2.5-flash',
      data: {
        title: 'Confirm Sunday site visit with Kabir',
        description: 'Call Kabir to confirm exact Sunday morning/evening slot.',
        priority: 'HIGH',
        suggestedDueAt: null,
        isDateAmbiguous: true,
        dateConfirmationPrompt: 'Please confirm exact Sunday date and time.',
        reason: 'Customer said Sunday without specifying time.',
        leadId: kabirLeadId,
      },
    });

    const taskSuggestRes = await request(app)
      .post(`/api/v1/ai/leads/${kabirLeadId}/suggest-task`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);

    expect(taskSuggestRes.status).toBe(201);
    expect(taskSuggestRes.body.data.output.isDateAmbiguous).toBe(true);
    const insightId = taskSuggestRes.body.data.id;
    createdInsightIds.push(insightId);
    spy.mockRestore();

    // Applying without dueAt fails safely
    const missingDue = await request(app)
      .post(`/api/v1/ai/insights/${insightId}/review`)
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({ decision: 'APPLY' });
    expect(missingDue.status).toBe(400);
    expect(missingDue.body.error.code).toBe('DUE_DATE_CONFIRMATION_REQUIRED');

    // Applying with confirmed dueAt creates Task
    const confirmedDue = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    const apply = () => request(app)
      .post(`/api/v1/ai/insights/${insightId}/review`)
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({ decision: 'APPLY', dueAt: confirmedDue, title: 'Edited site visit follow-up', description: 'Confirm the exact time with Kabir.' });
    const results = await Promise.all([apply(), apply()]);
    const applyRes = results.find((result) => result.status === 200)!;
    if (applyRes?.body.data?.appliedRecord?.id) createdTaskIds.push(applyRes.body.data.appliedRecord.id);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    const stored = await prisma.task.findUniqueOrThrow({ where: { id: applyRes.body.data.appliedRecord.id } });
    expect(stored).toMatchObject({ title: 'Edited site visit follow-up', description: 'Confirm the exact time with Kabir.', leadId: kabirLeadId });
    expect(stored.dueAt.toISOString()).toBe(confirmedDue);
  });

  it('validates guided draft input and includes agent instructions, tone and lead context without sending', async () => {
    const spy = jest.spyOn(geminiClient, 'generateStructuredJson').mockResolvedValueOnce({
      model: 'fixture-model', data: { channel: 'WHATSAPP', language: 'hinglish', subject: null,
        draftMessage: 'Aap kaunsa site visit slot prefer karenge?', tone: 'formal', cautions: [] },
    });
    try {
      const draft = (body: object) => request(app).post(`/api/v1/ai/leads/${kabirLeadId}/suggest-reply`)
        .set('Authorization', `Bearer ${horizonAgentToken}`).send(body);
      expect((await draft({ instructions: '   ', tone: 'formal' })).status).toBe(400);
      expect((await draft({ instructions: 'a'.repeat(1001) })).status).toBe(400);
      expect((await draft({ instructions: 'Ask about booking.', tone: 'unknown' })).status).toBe(400);
      expect(spy).not.toHaveBeenCalled();
      const before = await prisma.communication.count({ where: { leadId: kabirLeadId } });
      const instructions = 'Ask about the preferred site visit date.';
      const result = await draft({ instructions, channel: 'WHATSAPP', language: 'hinglish', tone: 'formal' });
      if (result.body.data?.id) createdInsightIds.push(result.body.data.id);
      expect(result.status).toBe(201);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0][0].prompt).toContain(instructions);
      expect(spy.mock.calls[0][0].prompt).toContain('formal tone');
      expect(spy.mock.calls[0][0].prompt).toContain('Kabir Malhotra');
      expect(result.body.data.reviewStatus).toBe('PENDING_REVIEW');
      expect(await prisma.communication.count({ where: { leadId: kabirLeadId } })).toBe(before);
    } finally {
      spy.mockRestore();
    }
  });

  it('POST /match-properties filters out hallucinated property IDs and grounds results in tenant inventory', async () => {
    const spy = jest.spyOn(geminiClient, 'generateStructuredJson').mockResolvedValueOnce({
      model: 'gemini-2.5-flash',
      data: {
        matches: [
          {
            propertyId: availablePropertyId,
            matchScore: 94,
            matchRationale: 'Matches location and budget.',
            matchingCriteria: ['Location', 'Budget'],
            mismatchedOrMissingCriteria: [],
          },
          {
            propertyId: '00000000-0000-0000-0000-000000000000',
            matchScore: 99,
            matchRationale: 'Hallucinated listing',
            matchingCriteria: [],
            mismatchedOrMissingCriteria: [],
          },
        ],
        summary: 'Found 1 matching available property.',
      },
    });

    const res = await request(app)
      .post(`/api/v1/ai/leads/${kabirLeadId}/match-properties`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);

    expect(res.status).toBe(201);
    expect(res.body.data.output.matches).toHaveLength(1);
    expect(res.body.data.output.matches[0].propertyId).toBe(availablePropertyId);
    createdInsightIds.push(res.body.data.id);
    spy.mockRestore();
  });

  it('prevents duplicate rapid summary calls unless force=true, and handles Gemini errors gracefully', async () => {
    // Rapid call without force reuses recent PENDING_REVIEW summary without invoking Gemini
    const dupSpy = jest.spyOn(geminiClient, 'generateStructuredJson');
    const dupRes = await request(app)
      .post(`/api/v1/ai/leads/${kabirLeadId}/summary`)
      .set('Authorization', `Bearer ${horizonAgentToken}`);
    expect(dupRes.status).toBe(201);
    expect(dupSpy).not.toHaveBeenCalled();
    dupSpy.mockRestore();

    const spy = jest
      .spyOn(geminiClient, 'generateStructuredJson')
      .mockRejectedValueOnce(new AppError('Gemini API request timed out', 504, 'GEMINI_TIMEOUT'))
      .mockRejectedValueOnce(new AppError('Rate limit exceeded', 429, 'GEMINI_RATE_LIMIT'))
      .mockRejectedValueOnce(new AppError('Gemini returned malformed JSON', 502, 'GEMINI_INVALID_OUTPUT'))
      .mockRejectedValueOnce(new AppError('Temporarily unavailable', 503, 'GEMINI_TEMPORARILY_UNAVAILABLE'));

    const timeoutRes = await request(app)
      .post(`/api/v1/ai/leads/${kabirLeadId}/summary`)
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({ force: true });
    expect(timeoutRes.status).toBe(504);

    const rateRes = await request(app)
      .post(`/api/v1/ai/leads/${kabirLeadId}/summary`)
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({ force: true });
    expect(rateRes.status).toBe(429);

    const malformedRes = await request(app)
      .post(`/api/v1/ai/leads/${kabirLeadId}/summary`)
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({ force: true });
    expect(malformedRes.status).toBe(502);

    const unavailableRes = await request(app)
      .post(`/api/v1/ai/leads/${kabirLeadId}/summary`)
      .set('Authorization', `Bearer ${horizonAgentToken}`)
      .send({ force: true });
    expect(unavailableRes.status).toBe(503);
    spy.mockRestore();
  });
});
