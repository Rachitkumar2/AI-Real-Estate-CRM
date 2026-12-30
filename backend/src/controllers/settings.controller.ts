import type { Request, Response, NextFunction } from 'express';
import { authService } from '../services/auth.service';
import { settingsService } from '../services/settings.service';

export const settingsController = {
  async changePassword(req: Request, res: Response, next: NextFunction) {
    try {
      await authService.changePassword(req.user!, req.body);
      res.json({ success: true, data: null });
    } catch (error) { next(error); }
  },
  async resetAgentPassword(req: Request, res: Response, next: NextFunction) {
    try {
      await authService.resetAgentPassword(req.user!, String(req.params.id), req.body.newPassword);
      res.json({ success: true, data: null });
    } catch (error) { next(error); }
  },
  async updateWorkspace(req: Request, res: Response, next: NextFunction) {
    try {
      const workspace = await settingsService.updateWorkspace(req.user!.organizationId, req.body);
      res.json({ success: true, data: workspace });
    } catch (error) { next(error); }
  },
  async listUsers(req: Request, res: Response, next: NextFunction) {
    try {
      const users = await settingsService.listUsers(req.user!.organizationId);
      res.json({ success: true, data: users });
    } catch (error) { next(error); }
  },
  async createAgent(req: Request, res: Response, next: NextFunction) {
    try {
      const user = await settingsService.createAgent(req.user!.organizationId, req.body);
      res.status(201).json({ success: true, data: user });
    } catch (error) { next(error); }
  },
  async updateAgent(req: Request, res: Response, next: NextFunction) {
    try {
      const user = await settingsService.updateAgent(req.user!.organizationId, String(req.params.id), req.body);
      res.json({ success: true, data: user });
    } catch (error) { next(error); }
  },
  async setAgentStatus(req: Request, res: Response, next: NextFunction) {
    try {
      const user = await settingsService.setAgentStatus(req.user!.organizationId, String(req.params.id), req.body.isActive);
      res.json({ success: true, data: user });
    } catch (error) { next(error); }
  },
};
