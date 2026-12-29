import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { AppError } from '../utils/AppError';

const MAX_RETRIES = 2;
const BASE_DELAY_MS = 800;

const isPlaceholder = (value?: string | null): boolean =>
  !value || /^(your-|replace-with-|changeme|example)/i.test(value.trim());

const extractJsonText = (raw: string): string => {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
};

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const extractStatusCode = (error: any): number => {
  const direct = Number(error?.status || error?.statusCode || error?.code || 0);
  if (direct >= 400 && direct < 600) return direct;
  const msg = String(error?.message || '');
  const match = msg.match(/\b(401|403|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : 0;
};

const parseRetryAfterMs = (error: any): number | null => {
  const header =
    error?.headers?.['retry-after'] ??
    error?.headers?.get?.('retry-after') ??
    error?.retryAfter;
  if (!header) return null;
  const seconds = Number(header);
  if (!Number.isNaN(seconds) && seconds > 0) {
    return Math.min(seconds * 1000, 10000);
  }
  return null;
};

const computeBackoffMs = (attempt: number, retryAfterMs: number | null): number => {
  if (retryAfterMs !== null) return retryAfterMs;
  const exp = BASE_DELAY_MS * Math.pow(2, attempt);
  const jitter = Math.floor(Math.random() * 350);
  return exp + jitter;
};

export const geminiClient = {
  isConfigured(): boolean {
    return !isPlaceholder(env.GEMINI_API_KEY);
  },

  async generateStructuredJson<T>(params: {
    systemInstruction: string;
    prompt: string;
    schema: z.ZodType<T>;
  }): Promise<{ data: T; model: string }> {
    if (!this.isConfigured()) {
      throw new AppError(
        'GEMINI_API_KEY is not configured in backend/.env',
        503,
        'GEMINI_NOT_CONFIGURED'
      );
    }

    const ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY! });
    const model = env.GEMINI_MODEL;

    let lastError: unknown;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      let timer: NodeJS.Timeout | undefined;
      try {
        const timeoutPromise = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new AppError('Gemini API request timed out', 504, 'GEMINI_TIMEOUT'));
          }, env.GEMINI_TIMEOUT_MS);
        });

        const response = await Promise.race([
          ai.models.generateContent({
            model,
            contents: params.prompt,
            config: {
              systemInstruction: params.systemInstruction,
              responseMimeType: 'application/json',
              temperature: 0.2,
            },
          }),
          timeoutPromise,
        ]);

        if (timer) clearTimeout(timer);

        const rawText = response.text;
        if (!rawText) {
          throw new AppError('Gemini returned an empty response', 502, 'GEMINI_INVALID_OUTPUT');
        }

        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(extractJsonText(rawText));
        } catch {
          throw new AppError('Gemini returned malformed JSON', 502, 'GEMINI_INVALID_OUTPUT');
        }

        const validated = params.schema.safeParse(parsedJson);
        if (!validated.success) {
          logger.warn(
            {
              model,
              keys: parsedJson && typeof parsedJson === 'object' ? Object.keys(parsedJson) : typeof parsedJson,
              fieldErrors: validated.error.flatten().fieldErrors,
            },
            'Gemini output failed Zod schema validation'
          );
          throw new AppError(
            'Gemini output failed schema validation',
            502,
            'GEMINI_INVALID_OUTPUT',
            validated.error.flatten().fieldErrors
          );
        }

        return { data: validated.data, model };
      } catch (error: any) {
        if (timer) clearTimeout(timer);
        lastError = error;

        if (error instanceof AppError) {
          // Never retry schema validation or configuration errors
          if (error.code === 'GEMINI_INVALID_OUTPUT' || error.code === 'GEMINI_NOT_CONFIGURED') {
            throw error;
          }
          // Timeout: retry only if attempts remain
          if (error.code === 'GEMINI_TIMEOUT' && attempt < MAX_RETRIES) {
            await sleep(computeBackoffMs(attempt, null));
            continue;
          }
          throw error;
        }

        const status = extractStatusCode(error);
        const message = String(error?.message || 'Gemini API request failed');

        // Never retry auth errors
        if (status === 401 || status === 403 || /api key|unauthorized|forbidden/i.test(message)) {
          throw new AppError(
            'Gemini API authentication failed. Please verify GEMINI_API_KEY.',
            502,
            'GEMINI_AUTH_ERROR'
          );
        }

        // Handle 429 separately without hammering quota
        if (status === 429 || /rate limit|quota|resource_exhausted/i.test(message)) {
          const retryAfterMs = parseRetryAfterMs(error);
          throw new AppError(
            'Gemini API quota or rate limit reached. Please wait before trying again.',
            429,
            'GEMINI_RATE_LIMIT',
            retryAfterMs ? { retryAfterSeconds: Math.ceil(retryAfterMs / 1000) } : undefined
          );
        }

        // Retry transient 503 and 5xx errors up to MAX_RETRIES
        const isTransient =
          status === 503 ||
          status === 500 ||
          status === 502 ||
          status === 504 ||
          /high demand|unavailable|overloaded|temporarily/i.test(message);

        if (isTransient && attempt < MAX_RETRIES) {
          const retryAfterMs = parseRetryAfterMs(error);
          await sleep(computeBackoffMs(attempt, retryAfterMs));
          continue;
        }

        if (status === 503 || /high demand|unavailable|overloaded/i.test(message)) {
          throw new AppError(
            'Gemini AI is temporarily experiencing high demand. Please retry in a few moments.',
            503,
            'GEMINI_TEMPORARILY_UNAVAILABLE'
          );
        }

        throw new AppError(message, 502, 'GEMINI_API_ERROR');
      }
    }

    throw lastError instanceof AppError
      ? lastError
      : new AppError(
          'Gemini AI is temporarily unavailable. Please try again shortly.',
          503,
          'GEMINI_TEMPORARILY_UNAVAILABLE'
        );
  },
};
