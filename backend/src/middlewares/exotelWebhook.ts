import { Request, Response, NextFunction } from 'express';
import { env } from '../config/env';
import { AppError } from '../utils/AppError';

const safeEqual = (left: string, right: string): boolean => {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  if (leftBuffer.length !== rightBuffer.length) return false;
  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
};

import crypto from 'crypto';

export const verifyExotelWebhook = (req: Request, _res: Response, next: NextFunction): void => {
  const username = env.EXOTEL_WEBHOOK_USERNAME;
  const password = env.EXOTEL_WEBHOOK_PASSWORD;

  if (!username || !password) {
    next(
      new AppError(
        'Exotel webhook Basic Auth credentials are not configured',
        503,
        'PROVIDER_NOT_CONFIGURED'
      )
    );
    return;
  }

  const authorization = req.header('authorization');
  if (!authorization?.startsWith('Basic ')) {
    next(new AppError('Missing Exotel webhook authentication', 401, 'INVALID_WEBHOOK_AUTH'));
    return;
  }

  let supplied: string;
  try {
    supplied = Buffer.from(authorization.slice(6), 'base64').toString('utf8');
  } catch {
    next(new AppError('Invalid Exotel webhook authentication', 401, 'INVALID_WEBHOOK_AUTH'));
    return;
  }

  if (!safeEqual(supplied, `${username}:${password}`)) {
    next(new AppError('Invalid Exotel webhook authentication', 401, 'INVALID_WEBHOOK_AUTH'));
    return;
  }

  next();
};
