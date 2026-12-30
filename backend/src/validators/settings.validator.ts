import { z } from 'zod';

const idParams = z.object({ id: z.string().uuid('Invalid agent ID') });
const name = z.string().trim().min(2).max(100);
const email = z.string().trim().email().max(254).toLowerCase();
const timezone = z.string().trim().min(1).max(100).refine((value) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}, 'Enter a valid time zone, such as Asia/Kolkata');
const currencies = new Set(Intl.supportedValuesOf('currency'));
const newPassword = z.string().min(8, 'Password must be at least 8 characters')
  .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password must be at most 72 bytes');

export const changePasswordSchema = {
  body: z.object({
    currentPassword: z.string().min(1, 'Enter your current password').max(1024),
    newPassword,
  }).strict().refine(({ currentPassword, newPassword }) => currentPassword !== newPassword, {
    path: ['newPassword'], message: 'Choose a different password',
  }),
};

export const resetAgentPasswordSchema = {
  params: idParams,
  body: z.object({ newPassword }).strict(),
};

export const updateWorkspaceSchema = {
  body: z.object({
    name: name.optional(),
    timezone: timezone.optional(),
    currency: z.string().trim().toUpperCase().refine((value) => currencies.has(value), 'Enter a valid ISO currency code').optional(),
  }).strict().refine((input) => Object.values(input).some((value) => value !== undefined), 'Provide at least one workspace setting'),
};

export const createAgentSchema = {
  body: z.object({
    name,
    email,
    password: newPassword,
  }).strict(),
};

export const updateAgentSchema = {
  params: idParams,
  body: z.object({ name: name.optional(), email: email.optional() }).strict()
    .refine((input) => input.name !== undefined || input.email !== undefined, 'Provide a name or email'),
};

export const setAgentStatusSchema = {
  params: idParams,
  body: z.object({ isActive: z.boolean() }).strict(),
};

export type WorkspaceSettingsInput = z.infer<typeof updateWorkspaceSchema.body>;
export type CreateAgentInput = z.infer<typeof createAgentSchema.body>;
export type UpdateAgentInput = z.infer<typeof updateAgentSchema.body>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema.body>;
