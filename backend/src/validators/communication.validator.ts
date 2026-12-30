import { z } from 'zod';

const channels = z.enum(['WHATSAPP', 'SMS', 'EMAIL', 'CALL', 'ACTIVITY']);

export const inboxSchema = { query: z.object({
  channel: z.enum(['ALL', ...channels.options]).default('ALL'),
  leadId: z.string().uuid().optional(),
  search: z.string().trim().max(150).optional(),
  status: z.enum(['QUEUED', 'SENT', 'DELIVERED', 'READ', 'RECEIVED', 'FAILED', 'MISSED', 'COMPLETED']).optional(),
  followUp: z.enum(['OVERDUE', 'UPCOMING']).optional(),
  hot: z.literal('true').optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}) };

export const communicationLeadSchema = {
  params: z.object({ leadId: z.string().uuid() }),
  query: z.object({ channel: channels.optional() }),
};

export const inboxReadSchema = { body: z.object({ messageId: z.string().uuid() }).strict() };

export const inboxMessageParamSchema = {
  params: z.object({ messageId: z.string().uuid() }),
};

export const resolveInboxMessageSchema = {
  ...inboxMessageParamSchema,
  body: z.object({ leadId: z.string().uuid() }).strict(),
};

export type InboxQuery = z.infer<typeof inboxSchema.query>;
export type LeadHistoryQuery = z.infer<typeof communicationLeadSchema.query>;
