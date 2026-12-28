import { z } from 'zod';

export const sendWhatsAppSchema = {
  body: z
    .object({
      leadId: z.string().uuid('Invalid lead ID'),
      body: z.string().trim().min(1).max(4096).optional(),
      templateName: z.string().trim().min(1).optional(),
      mediaUrl: z.string().trim().url().optional(),
    })
    .refine((data) => Boolean(data.body || data.templateName), {
      message: 'Either body or templateName is required',
      path: ['body'],
    }),
};

export const whatsappLeadParamSchema = {
  params: z.object({
    leadId: z.string().uuid('Invalid lead ID'),
  }),
};
