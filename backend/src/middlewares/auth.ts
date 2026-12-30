import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { UserRole } from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';
import { AuthUser } from '../types/express';
import { readSession } from '../utils/authSession';

interface JwtPayload extends AuthUser {
  type: 'access' | 'refresh';
  sessionId?: string;
}

/**
 * Verifies the Bearer JWT access token and attaches req.user.
 */
export const authenticate = async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next(new AppError('Authentication token is required', 401, 'UNAUTHORIZED'));
    return;
  }

  const token = authHeader.slice(7).trim();
  let decoded: JwtPayload;
  try {
    decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as JwtPayload;
  } catch {
    next(new AppError('Invalid or expired access token', 401, 'INVALID_TOKEN'));
    return;
  }
  if (decoded.type !== 'access' || typeof decoded.userId !== 'string' || typeof decoded.organizationId !== 'string') {
    next(new AppError('Invalid access token', 401, 'INVALID_TOKEN'));
    return;
  }

  try {
    const user = await prisma.user.findFirst({
      where: { id: decoded.userId, organizationId: decoded.organizationId, isActive: true },
      select: { id: true, organizationId: true, role: true, email: true, refreshTokenHash: true },
    });
    if (!user?.refreshTokenHash || readSession(user.refreshTokenHash).id !== decoded.sessionId) {
      next(new AppError('Session expired. Please log in again.', 401, 'SESSION_EXPIRED'));
      return;
    }
    req.user = {
      userId: user.id,
      organizationId: user.organizationId,
      role: user.role,
      email: user.email,
    };
    next();
  } catch (error) {
    next(error);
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
