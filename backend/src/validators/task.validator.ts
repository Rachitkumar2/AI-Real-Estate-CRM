import { z } from 'zod';
import { Priority, TaskStatus } from '@prisma/client';

const uuidParam = z.object({
  id: z.string().uuid('Invalid task ID'),
});

export const createTaskSchema = {
  body: z.object({
    leadId: z.string().uuid('Invalid lead ID'),
    assignedToId: z.string().uuid('Invalid user ID').optional().nullable(),
    title: z.string().trim().min(2).max(200),
    description: z.string().trim().max(1000).optional().nullable(),
    dueAt: z.coerce.date(),
    priority: z.nativeEnum(Priority).default(Priority.MEDIUM),
  }),
};

export const updateTaskSchema = {
  params: uuidParam,
  body: z.object({
    title: z.string().trim().min(2).max(200).optional(),
    description: z.string().trim().max(1000).optional().nullable(),
    dueAt: z.coerce.date().optional(),
    priority: z.nativeEnum(Priority).optional(),
    status: z.nativeEnum(TaskStatus).optional(),
  }),
};

export const listTasksSchema = {
  query: z.object({
    search: z.string().trim().max(200).optional(),
    leadId: z.string().uuid().optional(),
    assignedToId: z.string().uuid().optional(),
    status: z.nativeEnum(TaskStatus).optional(),
    priority: z.nativeEnum(Priority).optional(),
    filter: z.enum(['upcoming', 'overdue']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    sortOrder: z.enum(['asc', 'desc']).default('asc'),
  }),
};

export const taskIdParamSchema = {
  params: uuidParam,
};

export const assignTaskSchema = {
  params: uuidParam,
  body: z.object({
    assignedToId: z.string().uuid('Invalid assignee user ID'),
  }),
};
