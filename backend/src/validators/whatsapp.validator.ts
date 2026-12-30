import { z } from 'zod';

export const sendWhatsAppSchema = {
  body: z
    .object({
      leadId: z.string().uuid('Invalid lead ID'),
      body: z.string().trim().min(1).max(4096).optional(),
      templateName: z.string().trim().min(1).max(120).optional(),
      templateVariables: z.record(z.string().regex(/^[1-9]\d{0,2}$/), z.string().trim().min(1).max(500)
        .refine((value) => !/[\r\n\t]/.test(value), 'Template variables must fit on one line')).optional(),
      mediaUrl: z.string().trim().max(1600).url().refine((value) => {
        if (!URL.canParse(value)) return false;
        const url = new URL(value);
        return url.protocol === 'https:' && !url.username && !url.password;
      }, 'Use a public HTTPS attachment URL').optional(),
    })
    .refine((data) => Boolean(data.body || data.templateName || data.mediaUrl), {
      message: 'Enter a message, select an approved template, or attach media',
      path: ['body'],
    }).refine((data) => !data.templateName || (!data.body && !data.mediaUrl), {
      message: 'Send the approved template as its own message',
      path: ['templateName'],
    }).refine((data) => !data.templateVariables || Boolean(data.templateName), {
      message: 'Select a template before providing its variables',
      path: ['templateVariables'],
    }),
};

export const whatsappLeadParamSchema = {
  params: z.object({
    leadId: z.string().uuid('Invalid lead ID'),
  }),
};
