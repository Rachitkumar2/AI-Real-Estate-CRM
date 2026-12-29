import { Request, Response, NextFunction } from 'express';
import { taskService } from '../services/task.service';
import type { AuthUser } from '../types/express';

const agentScope = (user: AuthUser) => user.role === 'AGENT' ? user.userId : undefined;

export const taskController = {
  async create(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const task = await taskService.createTask(
        req.user!.organizationId,
        req.user!.userId,
        req.body
      );
      res.status(201).json({ success: true, data: task });
    } catch (err) {
      next(err);
    }
  },

  async list(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await taskService.listTasks(req.user!.organizationId, req.query, agentScope(req.user!));
      res.status(200).json({ success: true, data: result.items, pagination: result.pagination });
    } catch (err) {
      next(err);
    }
  },

  async listAssignees(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const assignees = await taskService.listAssignees(req.user!.organizationId);
      res.status(200).json({ success: true, data: assignees });
    } catch (err) {
      next(err);
    }
  },

  async getById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const task = await taskService.getTaskById(req.user!.organizationId, String(req.params.id), agentScope(req.user!));
      res.status(200).json({ success: true, data: task });
    } catch (err) {
      next(err);
    }
  },

  async update(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const task = await taskService.updateTask(
        req.user!.organizationId,
        String(req.params.id),
        req.user!.userId,
        req.body,
        agentScope(req.user!)
      );
      res.status(200).json({ success: true, data: task });
    } catch (err) {
      next(err);
    }
  },

  async complete(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const task = await taskService.completeTask(
        req.user!.organizationId,
        String(req.params.id),
        req.user!.userId,
        agentScope(req.user!)
      );
      res.status(200).json({ success: true, data: task });
    } catch (err) {
      next(err);
    }
  },

  async assign(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const task = await taskService.assignTask(
        req.user!.organizationId,
        String(req.params.id),
        req.user!.userId,
        req.body.assignedToId
      );
      res.status(200).json({ success: true, data: task });
    } catch (err) {
      next(err);
    }
  },

  async remove(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      await taskService.deleteTask(req.user!.organizationId, String(req.params.id));
      res.status(200).json({ success: true, message: 'Task deleted successfully' });
    } catch (err) {
      next(err);
    }
  },
};
