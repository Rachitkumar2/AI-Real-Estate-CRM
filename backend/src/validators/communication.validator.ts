import { z } from 'zod';

export const inboxSchema = { query: z.object({ channel: z.string().optional(), leadId: z.string().uuid().optional(), search: z.string().trim().optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(50) }) };
export const communicationLeadSchema = { params: z.object({ leadId: z.string().uuid() }) };
