import { Request, Response } from 'express';
import { env } from '../config/env';

/**
 * Returns service health, uptime, and environment metadata.
 */
export const getHealth = (_req: Request, res: Response): void => {
  res.status(200).json({
    success: true,
    data: {
      status: 'ok',
      service: 'real-estate-crm-api',
      version: env.API_VERSION,
      environment: env.NODE_ENV,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    },
  });
};
