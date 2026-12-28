import { z } from 'zod';

export const sendSmsSchema = {
  body: z
    .object({
      leadId: z.string().uuid('Invalid lead ID'),
      body: z.string().trim().min(1).max(1600).optional(),
      templateName: z.string().trim().min(1).optional(),
    })
    .refine((data) => Boolean(data.body || data.templateName), {
      message: 'Either body or templateName is required',
      path: ['body'],
    }),
};

export const smsLeadParamSchema = {
  params: z.object({
    leadId: z.string().uuid('Invalid lead ID'),
  }),
};
