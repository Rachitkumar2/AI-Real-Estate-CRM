import { z } from 'zod';
import { AIInsightType, AIReviewStatus } from '@prisma/client';

export const aiLeadParamSchema = {
  params: z.object({
    leadId: z.string().uuid('Invalid lead ID'),
  }),
  body: z
    .object({
      force: z.boolean().optional(),
    })
    .optional(),
};

export const suggestReplySchema = {
  params: z.object({
    leadId: z.string().uuid('Invalid lead ID'),
  }),
  body: z.object({
    channel: z.enum(['WHATSAPP', 'SMS', 'EMAIL']).default('WHATSAPP'),
    language: z.enum(['en', 'hi', 'hinglish']).default('en'),
  }),
};

export const listInsightsSchema = {
  query: z.object({
    leadId: z.string().uuid().optional(),
    type: z.nativeEnum(AIInsightType).optional(),
    reviewStatus: z.nativeEnum(AIReviewStatus).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  }),
};

export const reviewInsightSchema = {
  params: z.object({
    id: z.string().uuid('Invalid insight ID'),
  }),
  body: z.object({
    decision: z.enum(['APPROVE', 'REJECT', 'APPLY']),
    dueAt: z.coerce.date().optional(),
    title: z.string().trim().min(2).max(200).optional(),
    description: z.string().trim().max(1000).optional(),
  }),
};
