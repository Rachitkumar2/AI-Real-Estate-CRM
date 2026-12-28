import { UserRole } from '@prisma/client';

export interface AuthUser {
  userId: string;
  organizationId: string;
  role: UserRole;
  email: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}
