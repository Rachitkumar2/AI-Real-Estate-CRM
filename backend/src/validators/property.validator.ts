import { z } from 'zod';
import { LeadPropertyStatus, PropertyAvailability, PropertyType } from '@prisma/client';

const uuidParam = z.object({
  id: z.string().uuid('Invalid property ID'),
});

export const createPropertySchema = {
  body: z.object({
    projectName: z.string().trim().min(2).max(150),
    title: z.string().trim().min(2).max(200),
    location: z.string().trim().min(2).max(150),
    propertyType: z.nativeEnum(PropertyType),
    price: z.coerce.number().positive(),
    currency: z.string().trim().length(3).default('INR'),
    sizeSqFt: z.coerce.number().int().positive().optional().nullable(),
    bedrooms: z.coerce.number().int().nonnegative().optional().nullable(),
    availability: z.nativeEnum(PropertyAvailability).default(PropertyAvailability.AVAILABLE),
    description: z.string().trim().max(2000).optional().nullable(),
    brochureUrl: z.string().trim().url().optional().nullable(),
  }),
};

export const updatePropertySchema = {
  params: uuidParam,
  body: z.object({
    projectName: z.string().trim().min(2).max(150).optional(),
    title: z.string().trim().min(2).max(200).optional(),
    location: z.string().trim().min(2).max(150).optional(),
    propertyType: z.nativeEnum(PropertyType).optional(),
    price: z.coerce.number().positive().optional(),
    currency: z.string().trim().length(3).optional(),
    sizeSqFt: z.coerce.number().int().positive().optional().nullable(),
    bedrooms: z.coerce.number().int().nonnegative().optional().nullable(),
    availability: z.nativeEnum(PropertyAvailability).optional(),
    description: z.string().trim().max(2000).optional().nullable(),
    brochureUrl: z.string().trim().url().optional().nullable(),
  }),
};

export const listPropertiesSchema = {
  query: z.object({
    search: z.string().trim().optional(),
    location: z.string().trim().optional(),
    propertyType: z.nativeEnum(PropertyType).optional(),
    availability: z.nativeEnum(PropertyAvailability).optional(),
    minPrice: z.coerce.number().nonnegative().optional(),
    maxPrice: z.coerce.number().nonnegative().optional(),
    bedrooms: z.coerce.number().int().nonnegative().optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    sortBy: z.enum(['createdAt', 'price', 'sizeSqFt', 'projectName']).default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  }),
};

export const propertyIdParamSchema = {
  params: uuidParam,
};

export const matchPropertiesParamSchema = {
  params: z.object({
    leadId: z.string().uuid('Invalid lead ID'),
  }),
  query: z.object({ requirementsOnly: z.enum(['true', 'false']).optional() }),
};

export const linkLeadPropertySchema = {
  params: z.object({
    id: z.string().uuid('Invalid lead ID'),
  }),
  body: z.object({
    propertyId: z.string().uuid('Invalid property ID'),
    status: z.nativeEnum(LeadPropertyStatus).default(LeadPropertyStatus.SHORTLISTED),
    matchScore: z.coerce.number().int().min(0).max(100).optional(),
    matchReason: z.string().trim().max(500).optional(),
  }),
};

export const unlinkLeadPropertySchema = {
  params: z.object({
    id: z.string().uuid('Invalid lead ID'),
    propertyId: z.string().uuid('Invalid property ID'),
  }),
};
