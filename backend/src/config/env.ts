import dotenv from 'dotenv';
import { z } from 'zod';

const isTest = process.env.NODE_ENV === 'test';
dotenv.config({ path: isTest ? '.env.test.local' : '.env' });

const testDatabaseUrl = z.string().url().refine((value) => {
  try {
    const url = new URL(value);
    return ['postgresql:', 'postgres:'].includes(url.protocol) && url.pathname === '/realestate_crm_test';
  } catch {
    return false;
  }
}, 'TEST_DATABASE_URL must point to the realestate_crm_test PostgreSQL database');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  API_VERSION: z.string().default('v1'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET must be at least 16 characters'),
  JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET must be at least 16 characters'),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),

  // Twilio (WhatsApp Sandbox & SMS)
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_WHATSAPP_NUMBER: z.string().default('whatsapp:+14155238886'),
  TWILIO_SMS_NUMBER: z.string().optional(),
  TWILIO_SITE_VISIT_CONTENT_SID: z.preprocess((value) => value === '' ? undefined : value, z.string().regex(/^HX[a-f\d]{32}$/i).optional()),

  // Exotel programmable voice
  EXOTEL_API_KEY: z.string().optional(),
  EXOTEL_API_TOKEN: z.string().optional(),
  EXOTEL_SID: z.string().optional(),
  EXOTEL_SUBDOMAIN: z.string().default('api.exotel.com'),
  EXOTEL_CALLER_ID: z.string().optional(),
  EXOTEL_RECORDING_NOTICE_URL: z.string().url().optional(),
  EXOTEL_WEBHOOK_USERNAME: z.string().optional(),
  EXOTEL_WEBHOOK_PASSWORD: z.string().optional(),
  EXOTEL_CREATE_UNKNOWN_LEADS: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  EXOTEL_INBOUND_RECORDING_ENABLED: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),

  // Gmail OAuth and encrypted token storage
  GMAIL_CLIENT_ID: z.string().optional(),
  GMAIL_CLIENT_SECRET: z.string().optional(),
  GMAIL_REDIRECT_URI: z.string().url().optional(),
  GMAIL_TOKEN_ENCRYPTION_KEY: z.string().optional(),
  GMAIL_SYNC_LABEL: z.string().trim().max(120).optional(),
  GMAIL_SYNC_INTERVAL_MS: z.coerce.number().int().min(60000).default(60000),

  // Public Webhook Base URL (e.g. ngrok HTTPS URL)
  WEBHOOK_BASE_URL: z.string().optional(),
  INBOUND_PROVIDER_ROUTES: z.string().optional(),
  PUBLIC_ENQUIRY_ROUTES: z.string().optional(),
  SITE_VISIT_REMINDER_MINUTES: z.coerce.number().int().positive().max(10080).default(60),
  SITE_VISIT_REMINDERS_ENABLED: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  SITE_VISIT_REMINDER_POLL_MS: z.coerce.number().int().positive().default(60000),

  // Google Gemini AI
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-2.5-flash'),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().positive().default(25000),
});

const parsed = envSchema.extend({
  TEST_DATABASE_URL: isTest ? testDatabaseUrl : testDatabaseUrl.optional(),
}).safeParse({
  ...process.env,
  ...(isTest ? {
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    JWT_ACCESS_SECRET: 'local-jest-access-secret',
    JWT_REFRESH_SECRET: 'local-jest-refresh-secret',
  } : {}),
});

if (!parsed.success) {
  console.error('❌ Invalid environment variables:', parsed.error.flatten().fieldErrors);
  throw new Error('CRM environment configuration is invalid');
}

export const env = parsed.data;
