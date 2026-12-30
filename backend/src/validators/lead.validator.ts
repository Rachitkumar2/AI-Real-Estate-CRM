import { z } from 'zod';
import { LeadIntent, LeadSource, LeadStage, Priority, PropertyType } from '@prisma/client';

const uuidParam = z.object({
  id: z.string().uuid('Invalid lead ID'),
});

export const createLeadSchema = {
  body: z.object({
    fullName: z.string().trim().min(2).max(120),
    phone: z.string().trim().min(7).max(20),
    email: z.string().trim().email().toLowerCase().optional().nullable(),
    source: z.nativeEnum(LeadSource).optional(),
    ownerId: z.string().uuid().optional().nullable(),
    location: z.string().trim().max(150).optional().nullable(),
    propertyType: z.nativeEnum(PropertyType).optional().nullable(),
    minBudget: z.coerce.number().nonnegative().optional().nullable(),
    maxBudget: z.coerce.number().nonnegative().optional().nullable(),
    currency: z.string().trim().length(3).default('INR'),
    intent: z.nativeEnum(LeadIntent).optional(),
    preferences: z.record(z.unknown()).optional().nullable(),
    timeframe: z.string().trim().max(100).optional().nullable(),
    tags: z.array(z.string().trim().min(1)).optional(),
    priority: z.nativeEnum(Priority).optional(),
    nextFollowUpAt: z.coerce.date().optional().nullable(),
    allowDuplicate: z.boolean().optional().default(false),
  }),
};

export const updateLeadSchema = {
  params: uuidParam,
  body: z.object({
    fullName: z.string().trim().min(2).max(120).optional(),
    phone: z.string().trim().min(7).max(20).optional(),
    email: z.string().trim().email().toLowerCase().optional().nullable(),
    source: z.nativeEnum(LeadSource).optional(),
    location: z.string().trim().max(150).optional().nullable(),
    propertyType: z.nativeEnum(PropertyType).optional().nullable(),
    minBudget: z.coerce.number().nonnegative().optional().nullable(),
    maxBudget: z.coerce.number().nonnegative().optional().nullable(),
    currency: z.string().trim().length(3).optional(),
    intent: z.nativeEnum(LeadIntent).optional(),
    preferences: z.record(z.unknown()).optional().nullable(),
    timeframe: z.string().trim().max(100).optional().nullable(),
    tags: z.array(z.string().trim().min(1)).optional(),
    priority: z.nativeEnum(Priority).optional(),
    nextFollowUpAt: z.coerce.date().optional().nullable(),
    isDuplicateFlagged: z.boolean().optional(),
  }),
};

export const listLeadsSchema = {
  query: z.object({
    search: z.string().trim().optional(),
    ownerId: z.string().uuid().optional(),
    source: z.nativeEnum(LeadSource).optional(),
    stage: z.nativeEnum(LeadStage).optional(),
    priority: z.nativeEnum(Priority).optional(),
    location: z.string().trim().optional(),
    locationExact: z.literal('true').optional(),
    locationMissing: z.literal('true').optional(),
    propertyId: z.string().uuid().optional(),
    startDate: z.coerce.date().optional(),
    endDate: z.coerce.date().optional(),
    dueBefore: z.coerce.date().optional(),
    dueAfter: z.coerce.date().optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    sortBy: z.enum(['createdAt', 'updatedAt', 'leadScore', 'nextFollowUpAt', 'fullName']).default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  }),
};

export const leadIdParamSchema = {
  params: uuidParam,
};

export const assignLeadSchema = {
  params: uuidParam,
  body: z.object({
    ownerId: z.string().uuid('Invalid owner user ID'),
  }),
};

const consentChannels = z.object({
  WHATSAPP: z.boolean().optional(),
  SMS: z.boolean().optional(),
  EMAIL: z.boolean().optional(),
  CALL: z.boolean().optional(),
});

const consentUpdate = consentChannels.extend({
  source: z.enum(['EMAIL_REPLY', 'PHONE_CONVERSATION', 'MESSAGING_CONVERSATION', 'WRITTEN_FORM', 'IN_PERSON', 'OTHER']).optional(),
  expectedContact: z.string().trim().min(1).max(254).nullable().optional(),
}).strict().superRefine(({ source, expectedContact, ...channels }, context) => {
  const count = Object.keys(channels).length;
  if (!count) context.addIssue({ code: z.ZodIssueCode.custom, message: 'Select at least one consent channel.' });
  if ((source !== undefined || expectedContact !== undefined) && (count !== 1 || !source || expectedContact === undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Provide a source and current contact for one consent channel.' });
  }
});

export type LeadConsentUpdate = z.infer<typeof consentUpdate>;

export const updateLeadConsentSchema = { params: uuidParam, body: consentUpdate };

export const updateLeadStageSchema = {
  params: uuidParam,
  body: z.object({
    stage: z.nativeEnum(LeadStage),
    reason: z.string().trim().max(500).optional(),
    lostReason: z.string().trim().max(500).optional(),
  }),
};

export const addLeadNoteSchema = {
  params: uuidParam,
  body: z.object({
    title: z.string().trim().min(1).max(150).default('Agent note'),
    description: z.string().trim().min(1).max(2000),
    meetingAt: z.string().datetime({ offset: true }).optional(),
  }),
};

export const resolveLeadDuplicateSchema = {
  params: uuidParam,
  body: z.discriminatedUnion('decision', [
    z.object({ decision: z.literal('KEEP_SEPARATE') }).strict(),
    z.object({ decision: z.literal('LINK_EXISTING'), relatedLeadId: z.string().uuid() }).strict(),
  ]),
};
