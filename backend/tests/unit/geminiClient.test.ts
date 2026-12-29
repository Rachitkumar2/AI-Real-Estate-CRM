import { z } from 'zod';
import { env } from '../../src/config/env';
import {
  aiPropertyMatchOutputSchema,
  nextActionOutputSchema,
  requirementExtractionOutputSchema,
  suggestedReplyOutputSchema,
  suggestedTaskOutputSchema,
  summaryOutputSchema,
} from '../../src/ai/ai.schemas';

const mockGenerateContent = jest.fn();

jest.mock('@google/genai', () => ({
  GoogleGenAI: jest.fn().mockImplementation(() => ({
    models: {
      generateContent: mockGenerateContent,
    },
  })),
}));

import { geminiClient } from '../../src/ai/gemini.client';

describe('geminiClient Retry, Error Handling & Schema Normalization', () => {
  const originalKey = env.GEMINI_API_KEY;

  beforeEach(() => {
    env.GEMINI_API_KEY = 'test-gemini-key-for-unit-tests';
    mockGenerateContent.mockReset();
  });

  afterAll(() => {
    env.GEMINI_API_KEY = originalKey;
  });

  it('retries transient HTTP 503 and succeeds on subsequent attempt', async () => {
    mockGenerateContent
      .mockRejectedValueOnce({ status: 503, message: 'This model is currently experiencing high demand.' })
      .mockResolvedValueOnce({
        text: JSON.stringify({ ok: true }),
      });

    const result = await geminiClient.generateStructuredJson({
      systemInstruction: 'test',
      prompt: 'test',
      schema: z.object({ ok: z.boolean() }),
    });

    expect(result.data.ok).toBe(true);
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
  });

  it('returns 503 GEMINI_TEMPORARILY_UNAVAILABLE after max 2 retries on persistent 503', async () => {
    mockGenerateContent.mockRejectedValue({
      status: 503,
      message: 'This model is currently experiencing high demand.',
    });

    await expect(
      geminiClient.generateStructuredJson({
        systemInstruction: 'test',
        prompt: 'test',
        schema: z.object({ ok: z.boolean() }),
      })
    ).rejects.toMatchObject({
      statusCode: 503,
      code: 'GEMINI_TEMPORARILY_UNAVAILABLE',
    });

    // 1 initial attempt + 2 retries = 3 calls
    expect(mockGenerateContent).toHaveBeenCalledTimes(3);
  });

  it('does not retry HTTP 429 rate limits or 401 auth errors or malformed JSON', async () => {
    mockGenerateContent.mockRejectedValueOnce({ status: 429, message: 'Quota exceeded' });
    await expect(
      geminiClient.generateStructuredJson({
        systemInstruction: 'test',
        prompt: 'test',
        schema: z.object({ ok: z.boolean() }),
      })
    ).rejects.toMatchObject({ statusCode: 429, code: 'GEMINI_RATE_LIMIT' });
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);

    mockGenerateContent.mockRejectedValueOnce({ status: 401, message: 'Invalid API key' });
    await expect(
      geminiClient.generateStructuredJson({
        systemInstruction: 'test',
        prompt: 'test',
        schema: z.object({ ok: z.boolean() }),
      })
    ).rejects.toMatchObject({ statusCode: 502, code: 'GEMINI_AUTH_ERROR' });
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);

    mockGenerateContent.mockResolvedValueOnce({ text: '{bad-json' });
    await expect(
      geminiClient.generateStructuredJson({
        systemInstruction: 'test',
        prompt: 'test',
        schema: z.object({ ok: z.boolean() }),
      })
    ).rejects.toMatchObject({ statusCode: 502, code: 'GEMINI_INVALID_OUTPUT' });
    expect(mockGenerateContent).toHaveBeenCalledTimes(3);
  });

  it('normalizes semantically equivalent Gemini outputs while rejecting invalid required fields', () => {
    const summaryParsed = summaryOutputSchema.parse({
      summary: 'Lead wants 3 BHK.',
      customerRequirements: null,
      concernsAndObjections: undefined,
      commitments: [],
      unresolvedQuestions: null,
      communicationOverview: null,
      recommendedNextAction: null,
      referencedEventIds: null,
    });
    expect(summaryParsed.customerRequirements).toEqual([]);
    expect(summaryParsed.referencedEventIds).toEqual([]);

    const reqParsed = requirementExtractionOutputSchema.parse({
      propertyType: { value: '3 BHK Flat', sourceType: 'explicit', evidence: '3 BHK' },
      preferredLocation: { value: 'Rajpur Road', sourceType: 'EXPLICIT', evidence: 'Rajpur Road' },
      minBudget: { value: '8000000', sourceType: 'EXPLICIT', evidence: '80L' },
      maxBudget: { value: 9000000, sourceType: 'EXPLICIT', evidence: '90L' },
      currency: { value: '₹', sourceType: 'INFERRED', evidence: 'lakh' },
      bhk: { value: '3', sourceType: 'EXPLICIT', evidence: '3 BHK' },
      amenities: { value: null, sourceType: 'UNKNOWN', evidence: null },
      intent: { value: 'buy', sourceType: 'INFERRED', evidence: 'chahiye' },
      timeframe: { value: null, sourceType: 'UNKNOWN', evidence: null },
      siteVisitPreference: { value: 'Sunday', sourceType: 'EXPLICIT', evidence: 'Sunday' },
      missingOrAmbiguousFields: null,
      otherRequirements: null,
    });
    expect(reqParsed.propertyType.value).toBe('APARTMENT');
    expect(reqParsed.currency.value).toBe('INR');
    expect(reqParsed.intent.value).toBe('BUY');

    const replyParsed = suggestedReplyOutputSchema.parse({
      channel: 'WhatsApp',
      language: 'English',
      subject: '',
      draftMessage: 'Hello!',
      tone: null,
      cautions: null,
    });
    expect(replyParsed.channel).toBe('WHATSAPP');
    expect(replyParsed.language).toBe('en');
    expect(replyParsed.subject).toBeNull();

    const matchParsed = aiPropertyMatchOutputSchema.parse({
      matches: [
        {
          propertyId: 'prop-1',
          matchScore: 87.6,
          matchRationale: 'Good fit',
          matchingCriteria: null,
          mismatchedOrMissingCriteria: null,
        },
      ],
      summary: null,
    });
    expect(matchParsed.matches[0].matchScore).toBe(88);

    // Invalid required field still fails
    expect(() => summaryOutputSchema.parse({ summary: '' })).toThrow();
  });

  it('validates actual observed PROPERTY_MATCH output and edge-case shapes across all capabilities', () => {
    const observedPropertyMatch = {
      matches: [
        {
          propertyId: '9a852ce8-9a98-4815-b4fa-259140297182',
          matchScore: 100,
          matchRationale:
            "The property perfectly matches the lead's location preference (Rajpur Road, Dehradun), property type (APARTMENT), and falls comfortably within the budget range.",
          matchingCriteria: ['Rajpur Road, Dehradun location', 'APARTMENT property type'],
          mismatchedOrMissingCriteria: [],
        },
        {
          propertyId: '89885ea0-c13c-41ff-9560-d94b1a62d660',
          matchScore: '40%',
          matchRationale: 'Matches APARTMENT property type.',
          matchingCriteria: 'APARTMENT property type',
          mismatchedOrMissingCriteria: null,
        },
      ],
      summary: 'Property 9a852ce8-9a98-4815-b4fa-259140297182 is a 100% match.',
    };
    const parsedMatch = aiPropertyMatchOutputSchema.parse(observedPropertyMatch);
    expect(parsedMatch.matches).toHaveLength(2);
    expect(parsedMatch.matches[1].matchScore).toBe(40);
    expect(parsedMatch.matches[1].matchingCriteria).toEqual(['APARTMENT property type']);

    // Requirement extraction with omitted optional extractedFields & string amenities
    const sparseReq = requirementExtractionOutputSchema.parse({
      propertyType: { value: 'Flat', sourceType: 'EXPLICIT', evidence: 'flat' },
      amenities: { value: 'Swimming Pool', sourceType: 'EXPLICIT', evidence: 'pool' },
      bhk: { value: '3 BHK', sourceType: 'EXPLICIT', evidence: '3 BHK' },
    });
    expect(sparseReq.propertyType.value).toBe('APARTMENT');
    expect(sparseReq.amenities.value).toEqual(['Swimming Pool']);
    expect(sparseReq.bhk.value).toBe(3);
    expect(sparseReq.siteVisitPreference.sourceType).toBe('UNKNOWN');

    // Next action with FOLLOW_UP alias & empty supportingSignals
    const parsedAction = nextActionOutputSchema.parse({
      recommendedAction: 'Follow up with lead',
      actionType: 'follow up',
      priority: 'high',
      reason: 'Lead has not replied in 3 days',
      supportingSignals: [],
      relatedRecordIds: null,
    });
    expect(parsedAction.actionType).toBe('FOLLOW_UP');
    expect(parsedAction.supportingSignals.length).toBeGreaterThan(0);

    // Suggested task with null isDateAmbiguous and null leadId
    const parsedTask = suggestedTaskOutputSchema.parse({
      title: 'Call lead',
      description: null,
      priority: 'medium',
      suggestedDueAt: null,
      isDateAmbiguous: null,
      dateConfirmationPrompt: null,
      reason: 'Follow up needed',
      leadId: null,
    });
    expect(parsedTask.isDateAmbiguous).toBe(false);
    expect(parsedTask.leadId).toBe('');
  });
});
