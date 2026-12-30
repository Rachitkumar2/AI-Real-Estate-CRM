import bcrypt from 'bcrypt';
import { randomUUID } from 'node:crypto';
import jwt, { SignOptions } from 'jsonwebtoken';
import { UserRole } from '@prisma/client';
import { prisma } from '../config/prisma';
import { env } from '../config/env';
import { AppError } from '../utils/AppError';
import { normalizePhone } from '../utils/phone';
import { hashPassword } from '../utils/password';
import { compareRefreshToken, hashRefreshToken, readSession } from '../utils/authSession';
import type { AuthUser } from '../types/express';
import type { ChangePasswordInput } from '../validators/settings.validator';

interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

const signTokens = (payload: {
  userId: string;
  organizationId: string;
  role: UserRole;
  email: string;
}, sessionId: string): TokenPair => {
  const accessToken = jwt.sign(
    { ...payload, type: 'access', sessionId },
    env.JWT_ACCESS_SECRET,
    { expiresIn: env.JWT_ACCESS_EXPIRES_IN } as SignOptions
  );

  const refreshToken = jwt.sign(
    { ...payload, type: 'refresh', sessionId },
    env.JWT_REFRESH_SECRET,
    { expiresIn: env.JWT_REFRESH_EXPIRES_IN, jwtid: randomUUID() } as SignOptions
  );

  return { accessToken, refreshToken };
};

const toSlug = (name: string): string => {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${base || 'org'}-${Date.now().toString(36)}`;
};

const activeAccount = ({ userId, organizationId, role }: AuthUser) => ({ id: userId, organizationId, role, isActive: true });

async function verifyCurrentPassword(account: ReturnType<typeof activeAccount>, currentPassword: string) {
  const user = await prisma.user.findFirst({ where: account, select: { passwordHash: true } });
  if (!user || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw new AppError('Current password is incorrect', 400, 'INCORRECT_CURRENT_PASSWORD');
  }
  return user.passwordHash;
}

export const authService = {
  async register(input: {
    organizationName: string;
    name: string;
    email: string;
    password: string;
    phone?: string;
  }) {
    const existingUser = await prisma.user.findUnique({ where: { email: input.email } });
    if (existingUser) {
      throw new AppError('Email is already registered', 409, 'EMAIL_EXISTS');
    }

    const passwordHash = await hashPassword(input.password);

    const { organization, user } = await prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({
        data: {
          name: input.organizationName,
          slug: toSlug(input.organizationName),
        },
      });

      const user = await tx.user.create({
        data: {
          organizationId: organization.id,
          name: input.name,
          email: input.email,
          passwordHash,
          role: UserRole.MANAGER,
          phone: input.phone ? normalizePhone(input.phone) : null,
        },
      });

      return { organization, user };
    });

    const sessionId = randomUUID();
    const tokens = signTokens({
      userId: user.id,
      organizationId: organization.id,
      role: user.role,
      email: user.email,
    }, sessionId);

    const refreshTokenHash = await hashRefreshToken(tokens.refreshToken, sessionId);
    await prisma.user.update({
      where: { id: user.id },
      data: { refreshTokenHash },
    });

    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        organizationId: organization.id,
      },
      organization: {
        id: organization.id,
        name: organization.name,
        slug: organization.slug,
        currency: organization.currency,
        timezone: organization.timezone,
      },
      ...tokens,
    };
  },

  async login(input: { email: string; password: string }) {
    const user = await prisma.user.findUnique({
      where: { email: input.email },
      include: { organization: true },
    });

    if (!user || !user.isActive) {
      throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
    }

    const isPasswordValid = await bcrypt.compare(input.password, user.passwordHash);
    if (!isPasswordValid) {
      throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
    }

    const sessionId = randomUUID();
    const tokens = signTokens({
      userId: user.id,
      organizationId: user.organizationId,
      role: user.role,
      email: user.email,
    }, sessionId);

    const refreshTokenHash = await hashRefreshToken(tokens.refreshToken, sessionId);
    const saved = await prisma.user.updateMany({
      where: { id: user.id, isActive: true, passwordHash: user.passwordHash },
      data: { refreshTokenHash },
    });
    if (!saved.count) throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');

    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        organizationId: user.organizationId,
      },
      organization: {
        id: user.organization.id,
        name: user.organization.name,
        slug: user.organization.slug,
        currency: user.organization.currency,
        timezone: user.organization.timezone,
      },
      ...tokens,
    };
  },

  async refresh(refreshToken: string) {
    let decoded: { userId: string; type: string };
    try {
      decoded = jwt.verify(refreshToken, env.JWT_REFRESH_SECRET) as {
        userId: string;
        type: string;
      };
    } catch {
      throw new AppError('Invalid or expired refresh token', 401, 'INVALID_REFRESH_TOKEN');
    }

    if (decoded.type !== 'refresh') {
      throw new AppError('Invalid token type', 401, 'INVALID_REFRESH_TOKEN');
    }

    const user = await prisma.user.findUnique({ where: { id: decoded.userId } });
    if (!user || !user.isActive || !user.refreshTokenHash) {
      throw new AppError('Session expired. Please log in again.', 401, 'SESSION_EXPIRED');
    }

    const isMatch = await compareRefreshToken(refreshToken, user.refreshTokenHash);
    if (!isMatch) {
      throw new AppError('Refresh token revoked or invalid', 401, 'INVALID_REFRESH_TOKEN');
    }

    const sessionId = readSession(user.refreshTokenHash).id ?? randomUUID();
    const tokens = signTokens({
      userId: user.id,
      organizationId: user.organizationId,
      role: user.role,
      email: user.email,
    }, sessionId);

    const newRefreshTokenHash = await hashRefreshToken(tokens.refreshToken, sessionId);
    const saved = await prisma.user.updateMany({
      where: { id: user.id, isActive: true, refreshTokenHash: user.refreshTokenHash },
      data: { refreshTokenHash: newRefreshTokenHash },
    });
    if (!saved.count) throw new AppError('Session expired. Please log in again.', 401, 'SESSION_EXPIRED');

    return tokens;
  },

  async logout(userId: string) {
    await prisma.user.update({
      where: { id: userId },
      data: { refreshTokenHash: null },
    });
  },

  async changePassword(actor: AuthUser, input: ChangePasswordInput) {
    const account = activeAccount(actor);
    let changed: number;
    try {
      const currentHash = await verifyCurrentPassword(account, input.currentPassword);
      const passwordHash = await hashPassword(input.newPassword);
      const result = await prisma.user.updateMany({
        where: { ...account, passwordHash: currentHash },
        data: { passwordHash, refreshTokenHash: null },
      });
      changed = result.count;
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('Unable to change password', 500, 'PASSWORD_CHANGE_FAILED');
    }

    if (!changed) {
      throw new AppError('Account changed during this request. Sign in again and retry.', 409, 'ACCOUNT_CHANGED');
    }
  },

  async resetAgentPassword(manager: AuthUser, agentId: string, newPassword: string) {
    if (manager.role !== UserRole.MANAGER) {
      throw new AppError('Insufficient permissions for this action', 403, 'FORBIDDEN');
    }
    try {
      const passwordHash = await hashPassword(newPassword);
      const result = await prisma.user.updateMany({
        where: { id: agentId, organizationId: manager.organizationId, role: UserRole.AGENT },
        data: { passwordHash, refreshTokenHash: null },
      });
      if (!result.count) throw new AppError('Agent not found', 404, 'AGENT_NOT_FOUND');
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('Unable to reset the agent password', 500, 'PASSWORD_RESET_FAILED');
    }
  },

  async getMe(userId: string, organizationId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId, organizationId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        phone: true,
        isActive: true,
        organizationId: true,
        createdAt: true,
        organization: {
          select: {
            id: true,
            name: true,
            slug: true,
            timezone: true,
            currency: true,
          },
        },
      },
    });

    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    return user;
  },
};
