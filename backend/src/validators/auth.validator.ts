import { z } from 'zod';

export const registerSchema = {
  body: z.object({
    organizationName: z.string().trim().min(2).max(100),
    name: z.string().trim().min(2).max(100),
    email: z.string().trim().email().toLowerCase(),
    password: z.string().min(8).max(100),
    phone: z.string().trim().optional(),
  }),
};

export const loginSchema = {
  body: z.object({
    email: z.string().trim().email().toLowerCase(),
    password: z.string().min(1),
  }),
};

export const refreshSchema = {
  body: z.object({
    refreshToken: z.string().min(1),
  }),
};
