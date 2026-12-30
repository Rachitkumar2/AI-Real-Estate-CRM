import { Prisma } from '@prisma/client';
import { settingsRepository } from '../repositories/settings.repository';
import { AppError } from '../utils/AppError';
import { hashPassword } from '../utils/password';
import type { CreateAgentInput, UpdateAgentInput, WorkspaceSettingsInput } from '../validators/settings.validator';

function teamWriteError(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') throw new AppError('Email is already registered', 409, 'EMAIL_EXISTS');
    if (error.code === 'P2025') throw new AppError('Agent not found', 404, 'AGENT_NOT_FOUND');
  }
  // Never serialize a failed credential-bearing write into logs or responses.
  throw new AppError('Unable to save the agent account', 500, 'AGENT_WRITE_FAILED');
}

export const settingsService = {
  updateWorkspace(organizationId: string, input: WorkspaceSettingsInput) {
    return settingsRepository.updateWorkspace(organizationId, input);
  },
  listUsers(organizationId: string) {
    return settingsRepository.listUsers(organizationId);
  },
  async createAgent(organizationId: string, input: CreateAgentInput) {
    const passwordHash = await hashPassword(input.password);
    return settingsRepository.createAgent(organizationId, input.name, input.email, passwordHash).catch(teamWriteError);
  },
  updateAgent(organizationId: string, id: string, input: UpdateAgentInput) {
    return settingsRepository.updateAgent(organizationId, id, input).catch(teamWriteError);
  },
  setAgentStatus(organizationId: string, id: string, isActive: boolean) {
    return settingsRepository.setAgentStatus(organizationId, id, isActive).catch(teamWriteError);
  },
};
