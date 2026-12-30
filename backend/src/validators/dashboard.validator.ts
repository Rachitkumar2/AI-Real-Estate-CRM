import { z } from 'zod';
import { LeadSource } from '@prisma/client';

export const dashboardFilterSchema = {
  query: z
    .object({
      startDate: z.coerce.date().optional(),
      endDate: z.coerce.date().optional(),
      ownerId: z.string().uuid('Invalid owner ID').optional(),
      source: z.nativeEnum(LeadSource).optional(),
      location: z.string().trim().max(150).optional(),
      propertyId: z.string().uuid('Invalid property ID').optional(),
    })
    .refine(
      (q) => !q.startDate || !q.endDate || q.startDate.getTime() <= q.endDate.getTime(),
      {
        message: 'startDate must be on or before endDate',
        path: ['startDate'],
      }
    ),
};
