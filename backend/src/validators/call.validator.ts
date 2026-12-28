import { z } from 'zod';

export const createCallSchema = {
  body: z.object({
    leadId: z.string().uuid(),
    record: z.boolean().optional().default(true),
  }),
};

export const callIdParamSchema = {
  params: z.object({ id: z.string().uuid() }),
};

export const callLeadParamSchema = {
  params: z.object({ leadId: z.string().uuid() }),
};
