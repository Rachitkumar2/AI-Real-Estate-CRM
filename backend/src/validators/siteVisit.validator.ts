import { z } from 'zod';
import { SiteVisitStatus } from '@prisma/client';

const uuidParam = z.object({
  id: z.string().uuid('Invalid site visit ID'),
});
const queryBoolean = z.enum(['true', 'false']).transform((value) => value === 'true').optional();
const customerFeedback = z.string().trim().max(2000).optional().nullable();

export const createSiteVisitSchema = {
  body: z.object({
    leadId: z.string().uuid('Invalid lead ID'),
    propertyId: z.string().uuid('Invalid property ID'),
    assignedToId: z.string().uuid('Invalid agent user ID').optional().nullable(),
    scheduledAt: z.coerce.date(),
    customerFeedback,
    createFollowUpTask: z.boolean().optional().default(true),
  }),
};

export const updateSiteVisitSchema = {
  params: uuidParam,
  body: z.object({
    scheduledAt: z.coerce.date().optional(),
    status: z.nativeEnum(SiteVisitStatus).optional(),
    assignedToId: z.string().uuid('Invalid agent user ID').optional(),
    customerFeedback,
  }),
};

export const cancelSiteVisitSchema = {
  params: uuidParam,
  body: z.object({
    reason: z.string().trim().max(500).optional(),
  }),
};

export const listSiteVisitsSchema = {
  query: z.object({
    search: z.string().trim().max(200).optional(),
    leadId: z.string().uuid().optional(),
    propertyId: z.string().uuid().optional(),
    assignedToId: z.string().uuid().optional(),
    status: z.nativeEnum(SiteVisitStatus).optional(),
    upcoming: queryBoolean,
    from: z.coerce.date().optional(),
    before: z.coerce.date().optional(),
    todayFrom: z.coerce.date().optional(),
    todayBefore: z.coerce.date().optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    sortOrder: z.enum(['asc', 'desc']).default('asc'),
  }),
};

export const siteVisitIdParamSchema = {
  params: uuidParam,
};
