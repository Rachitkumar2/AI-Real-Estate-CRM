import { UserRole, type Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import type { UpdateAgentInput, WorkspaceSettingsInput } from '../validators/settings.validator';

const workspaceFields = { id: true, name: true, slug: true, timezone: true, currency: true } satisfies Prisma.OrganizationSelect;
const teamFields = {
  id: true, name: true, email: true, role: true, isActive: true, createdAt: true,
} satisfies Prisma.UserSelect;

export const settingsRepository = {
  updateWorkspace(organizationId: string, input: WorkspaceSettingsInput) {
    return prisma.organization.update({ where: { id: organizationId }, data: input, select: workspaceFields });
  },
  listUsers(organizationId: string) {
    return prisma.user.findMany({
      where: { organizationId }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: teamFields,
    });
  },
  createAgent(organizationId: string, name: string, email: string, passwordHash: string) {
    return prisma.user.create({
      data: { organizationId, name, email, passwordHash, role: UserRole.AGENT }, select: teamFields,
    });
  },
  updateAgent(organizationId: string, id: string, input: UpdateAgentInput) {
    return prisma.user.update({
      where: { id, organizationId, role: UserRole.AGENT }, data: input, select: teamFields,
    });
  },
  setAgentStatus(organizationId: string, id: string, isActive: boolean) {
    return prisma.user.update({
      where: { id, organizationId, role: UserRole.AGENT },
      data: { isActive, ...(isActive ? {} : { refreshTokenHash: null }) },
      select: teamFields,
    });
  },
};
