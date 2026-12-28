import { Request, Response, NextFunction } from 'express';
import twilio from 'twilio';
import { env } from '../config/env';
import { AppError } from '../utils/AppError';

const isPlaceholder = (val?: string): boolean => {
  if (!val) return true;
  return val.includes('your-') || val.includes('replace-with');
};

/**
 * Verifies Twilio's X-Twilio-Signature header on webhook requests.
 */
export const verifyTwilioSignature = (
  req: Request,
  _res: Response,
  next: NextFunction
): void => {
  const authToken = env.TWILIO_AUTH_TOKEN;
  if (isPlaceholder(authToken)) {
    next(
      new AppError(
        'TWILIO_AUTH_TOKEN is required to verify Twilio webhooks',
        503,
        'PROVIDER_NOT_CONFIGURED'
      )
    );
    return;
  }

  const signature = req.header('x-twilio-signature');
  if (!signature) {
    next(new AppError('Missing X-Twilio-Signature header', 403, 'INVALID_WEBHOOK_SIGNATURE'));
    return;
  }

  const baseUrl =
    env.WEBHOOK_BASE_URL && !isPlaceholder(env.WEBHOOK_BASE_URL)
      ? env.WEBHOOK_BASE_URL.replace(/\/$/, '')
      : `${req.protocol}://${req.get('host')}`;

  const fullUrl = `${baseUrl}${req.originalUrl}`;
  const isValid = twilio.validateRequest(authToken!, signature, fullUrl, req.body ?? {});

  if (!isValid) {
    next(new AppError('Invalid Twilio webhook signature', 403, 'INVALID_WEBHOOK_SIGNATURE'));
    return;
  }

  next();
};
