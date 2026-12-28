import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { UserRole } from '@prisma/client';
import { env } from '../config/env';
import { AppError } from '../utils/AppError';
import { AuthUser } from '../types/express';

interface JwtPayload extends AuthUser {
  type: 'access' | 'refresh';
}

/**
 * Verifies the Bearer JWT access token and attaches req.user.
 */
export const authenticate = (req: Request, _res: Response, next: NextFunction): void => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next(new AppError('Authentication token is required', 401, 'UNAUTHORIZED'));
    return;
  }

  const token = authHeader.slice(7).trim();
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as JwtPayload;
    if (decoded.type !== 'access') {
      next(new AppError('Invalid token type', 401, 'INVALID_TOKEN'));
      return;
    }

    req.user = {
      userId: decoded.userId,
      organizationId: decoded.organizationId,
      role: decoded.role,
      email: decoded.email,
    };
    next();
  } catch {
    next(new AppError('Invalid or expired access token', 401, 'INVALID_TOKEN'));
  }
};

/**
 * Restricts route access to specific user roles.
 */
export const requireRole = (...allowedRoles: UserRole[]) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      next(new AppError('Insufficient permissions for this action', 403, 'FORBIDDEN'));
      return;
    }
    next();
  };
};
