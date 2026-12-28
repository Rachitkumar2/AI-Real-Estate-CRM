import { ActivityType, Prisma, TaskStatus } from '@prisma/client';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';

export const taskService = {
  async createTask(organizationId: string, actorUserId: string, input: any) {
    const lead = await prisma.lead.findFirst({
      where: { id: input.leadId, organizationId },
    });
    if (!lead) {
      throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    }

    const assigneeId = input.assignedToId ?? actorUserId;
    const assignee = await prisma.user.findFirst({
      where: { id: assigneeId, organizationId, isActive: true },
    });
    if (!assignee) {
      throw new AppError('Assigned user not found in this organization', 400, 'INVALID_ASSIGNEE');
    }

    return prisma.$transaction(async (tx) => {
      const task = await tx.task.create({
        data: {
          organizationId,
          leadId: input.leadId,
          assignedToId: assigneeId,
          title: input.title,
          description: input.description,
          dueAt: input.dueAt,
          priority: input.priority,
        },
        include: {
          lead: { select: { id: true, fullName: true } },
          assignedTo: { select: { id: true, name: true, email: true } },
        },
      });

      await tx.activity.create({
        data: {
          organizationId,
          leadId: input.leadId,
          userId: actorUserId,
          type: ActivityType.TASK,
          title: 'Follow-up task created',
          description: `${task.title} (due ${task.dueAt.toISOString()})`,
        },
      });

      return task;
    });
  },

  async listTasks(organizationId: string, query: any) {
    const now = new Date();
    const where: Prisma.TaskWhereInput = {
      organizationId,
      ...(query.leadId ? { leadId: query.leadId } : {}),
      ...(query.assignedToId ? { assignedToId: query.assignedToId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.priority ? { priority: query.priority } : {}),
      ...(query.filter === 'upcoming'
        ? { status: TaskStatus.PENDING, dueAt: { gte: now } }
        : {}),
      ...(query.filter === 'overdue'
        ? { status: TaskStatus.PENDING, dueAt: { lt: now } }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [items, total] = await Promise.all([
      prisma.task.findMany({
        where,
        skip,
        take: query.limit,
        orderBy: { dueAt: query.sortOrder },
        include: {
          lead: { select: { id: true, fullName: true, phone: true } },
          assignedTo: { select: { id: true, name: true, email: true } },
        },
      }),
      prisma.task.count({ where }),
    ]);

    return {
      items,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  },

  async getTaskById(organizationId: string, id: string) {
    const task = await prisma.task.findFirst({
      where: { id, organizationId },
      include: {
        lead: { select: { id: true, fullName: true, phone: true } },
        assignedTo: { select: { id: true, name: true, email: true } },
      },
    });
    if (!task) {
      throw new AppError('Task not found', 404, 'TASK_NOT_FOUND');
    }
    return task;
  },

  async updateTask(organizationId: string, id: string, actorUserId: string, input: any) {
    const existing = await prisma.task.findFirst({
      where: { id, organizationId },
    });
    if (!existing) {
      throw new AppError('Task not found', 404, 'TASK_NOT_FOUND');
    }

    return prisma.$transaction(async (tx) => {
      const updated = await tx.task.update({
        where: { id },
        data: {
          ...input,
          ...(input.status === TaskStatus.COMPLETED && !existing.completedAt
            ? { completedAt: new Date() }
            : {}),
        },
        include: {
          lead: { select: { id: true, fullName: true } },
          assignedTo: { select: { id: true, name: true, email: true } },
        },
      });

      await tx.activity.create({
        data: {
          organizationId,
          leadId: existing.leadId,
          userId: actorUserId,
          type: ActivityType.TASK,
          title: 'Task updated',
          description: `Task "${updated.title}" updated (status: ${updated.status})`,
        },
      });

      return updated;
    });
  },

  async completeTask(organizationId: string, id: string, actorUserId: string) {
    const existing = await prisma.task.findFirst({
      where: { id, organizationId },
    });
    if (!existing) {
      throw new AppError('Task not found', 404, 'TASK_NOT_FOUND');
    }

    return prisma.$transaction(async (tx) => {
      const completed = await tx.task.update({
        where: { id },
        data: {
          status: TaskStatus.COMPLETED,
          completedAt: new Date(),
        },
        include: {
          lead: { select: { id: true, fullName: true } },
          assignedTo: { select: { id: true, name: true, email: true } },
        },
      });

      await tx.activity.create({
        data: {
          organizationId,
          leadId: existing.leadId,
          userId: actorUserId,
          type: ActivityType.TASK,
          title: 'Task completed',
          description: `Completed task: ${completed.title}`,
        },
      });

      return completed;
    });
  },

  async assignTask(
    organizationId: string,
    id: string,
    actorUserId: string,
    assignedToId: string
  ) {
    const [existing, assignee] = await Promise.all([
      prisma.task.findFirst({ where: { id, organizationId } }),
      prisma.user.findFirst({ where: { id: assignedToId, organizationId, isActive: true } }),
    ]);

    if (!existing) {
      throw new AppError('Task not found', 404, 'TASK_NOT_FOUND');
    }
    if (!assignee) {
      throw new AppError('Target assignee not found in this organization', 400, 'INVALID_ASSIGNEE');
    }

    return prisma.$transaction(async (tx) => {
      const updated = await tx.task.update({
        where: { id },
        data: { assignedToId },
        include: {
          lead: { select: { id: true, fullName: true } },
          assignedTo: { select: { id: true, name: true, email: true } },
        },
      });

      await tx.activity.create({
        data: {
          organizationId,
          leadId: existing.leadId,
          userId: actorUserId,
          type: ActivityType.TASK,
          title: 'Task reassigned',
          description: `Task "${updated.title}" reassigned to ${assignee.name}`,
        },
      });

      return updated;
    });
  },

  async deleteTask(organizationId: string, id: string) {
    const existing = await prisma.task.findFirst({
      where: { id, organizationId },
    });
    if (!existing) {
      throw new AppError('Task not found', 404, 'TASK_NOT_FOUND');
    }

    await prisma.task.delete({ where: { id } });
  },
};
