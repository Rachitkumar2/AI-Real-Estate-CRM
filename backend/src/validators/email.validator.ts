import { z } from 'zod';

export const sendEmailSchema = { body: z.object({ leadId: z.string().uuid(), to: z.string().email(), subject: z.string().trim().min(1).max(250), body: z.string().trim().min(1).max(100000), propertyId: z.string().uuid().optional() }) };
