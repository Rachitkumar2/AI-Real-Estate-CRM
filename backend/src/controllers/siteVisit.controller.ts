import { Request, Response, NextFunction } from 'express';
import { siteVisitService } from '../services/siteVisit.service';
import type { AuthUser } from '../types/express';

const agentScope = (user: AuthUser) => user.role === 'AGENT' ? user.userId : undefined;

export const siteVisitController = {
  async create(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await siteVisitService.scheduleSiteVisit(
        req.user!.organizationId,
        req.user!.userId,
        req.body
      );
      res.status(201).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  },

  async list(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await siteVisitService.listSiteVisits(req.user!.organizationId, req.query, agentScope(req.user!));
      res.status(200).json({ success: true, data: result.items, pagination: result.pagination, summary: result.summary });
    } catch (err) {
      next(err);
    }
  },

  async getById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const visit = await siteVisitService.getSiteVisitById(
        req.user!.organizationId,
        String(req.params.id),
        agentScope(req.user!)
      );
      res.status(200).json({ success: true, data: visit });
    } catch (err) {
      next(err);
    }
  },

  async update(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const visit = await siteVisitService.updateSiteVisit(
        req.user!.organizationId,
        String(req.params.id),
        req.user!.userId,
        req.body,
        agentScope(req.user!)
      );
      res.status(200).json({ success: true, data: visit });
    } catch (err) {
      next(err);
    }
  },

  async cancel(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const visit = await siteVisitService.cancelSiteVisit(
        req.user!.organizationId,
        String(req.params.id),
        req.user!.userId,
        req.body?.reason
      );
      res.status(200).json({ success: true, data: visit });
    } catch (err) {
      next(err);
    }
  },
};
