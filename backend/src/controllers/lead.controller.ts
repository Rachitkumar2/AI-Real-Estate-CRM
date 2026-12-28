import { Request, Response, NextFunction } from 'express';
import { leadService } from '../services/lead.service';

export const leadController = {
  async create(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const lead = await leadService.createLead(
        req.user!.organizationId,
        req.user!.userId,
        req.body
      );
      res.status(201).json({ success: true, data: lead });
    } catch (err) {
      next(err);
    }
  },

  async list(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await leadService.listLeads(req.user!.organizationId, req.query);
      res.status(200).json({ success: true, data: result.items, pagination: result.pagination });
    } catch (err) {
      next(err);
    }
  },

  async getById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const lead = await leadService.getLeadById(req.user!.organizationId, String(req.params.id));
      res.status(200).json({ success: true, data: lead });
    } catch (err) {
      next(err);
    }
  },

  async update(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const lead = await leadService.updateLead(
        req.user!.organizationId,
        String(req.params.id),
        req.body
      );
      res.status(200).json({ success: true, data: lead });
    } catch (err) {
      next(err);
    }
  },

  async remove(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      await leadService.deleteLead(req.user!.organizationId, String(req.params.id));
      res.status(200).json({ success: true, message: 'Lead deleted successfully' });
    } catch (err) {
      next(err);
    }
  },

  async assign(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const lead = await leadService.assignLead(
        req.user!.organizationId,
        String(req.params.id),
        req.user!.userId,
        req.body.ownerId
      );
      res.status(200).json({ success: true, data: lead });
    } catch (err) {
      next(err);
    }
  },

  async updateStage(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const lead = await leadService.updateStage(
        req.user!.organizationId,
        String(req.params.id),
        req.user!.userId,
        req.body
      );
      res.status(200).json({ success: true, data: lead });
    } catch (err) {
      next(err);
    }
  },

  async addNote(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const note = await leadService.addNote(
        req.user!.organizationId,
        String(req.params.id),
        req.user!.userId,
        req.body
      );
      res.status(201).json({ success: true, data: note });
    } catch (err) {
      next(err);
    }
  },

  async getActivities(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const activities = await leadService.getActivities(
        req.user!.organizationId,
        String(req.params.id)
      );
      res.status(200).json({ success: true, data: activities });
    } catch (err) {
      next(err);
    }
  },

  async getTimeline(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const timeline = await leadService.getTimeline(
        req.user!.organizationId,
        String(req.params.id)
      );
      res.status(200).json({ success: true, data: timeline });
    } catch (err) {
      next(err);
    }
  },
};
