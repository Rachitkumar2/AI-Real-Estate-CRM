import { PropertyType } from '@prisma/client';
import { z } from 'zod';
import { normalizePhone } from '../utils/phone';

export const publicEnquiryIdentifier = z.string().regex(/^[a-z][a-z0-9-]{1,59}$/);

const budget = z.number().finite().min(0).max(9999999999999).multipleOf(0.01);

export const publicEnquirySchema = {
  params: z.object({ identifier: publicEnquiryIdentifier }),
  body: z.object({
    fullName: z.string().trim().min(2).max(120),
    phone: z.string().trim().max(32).regex(/^\+[\d().\s-]+$/, 'Include the international country code.')
      .transform(normalizePhone).refine((phone) => /^\+[1-9]\d{6,14}$/.test(phone), 'Enter a valid international phone number.'),
    email: z.string().trim().max(254).email().toLowerCase(),
    location: z.string().trim().min(2).max(150),
    propertyType: z.nativeEnum(PropertyType),
    property: z.string().trim().max(160).optional(),
    minBudget: budget,
    maxBudget: budget,
    message: z.string().trim().min(2).max(2000),
    consent: z.literal(true, { errorMap: () => ({ message: 'Consent to be contacted is required.' }) }),
    website: z.string().trim().max(200).optional(),
  }).strict().refine(({ minBudget, maxBudget }) => minBudget <= maxBudget, {
    path: ['maxBudget'], message: 'Maximum budget must be at least the minimum budget.',
  }),
};

export type PublicEnquiry = z.infer<typeof publicEnquirySchema.body>;
