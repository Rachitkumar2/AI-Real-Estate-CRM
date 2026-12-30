import { Request, Response, NextFunction } from 'express';
import { aiService } from '../services/ai.service';

export const aiController = {
  async summary(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await aiService.summarizeLead(
        req.user!.organizationId,
        String(req.params.leadId),
        Boolean(req.body?.force)
      );
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async extractRequirements(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await aiService.extractRequirements(
        req.user!.organizationId,
        String(req.params.leadId)
      );
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async score(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await aiService.scoreLead(
        req.user!.organizationId,
        String(req.params.leadId)
      );
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async nextAction(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await aiService.suggestNextAction(
        req.user!.organizationId,
        String(req.params.leadId)
      );
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async suggestReply(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await aiService.suggestReply(
        req.user!.organizationId,
        String(req.params.leadId),
        req.body
      );
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async suggestTask(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await aiService.suggestTask(
        req.user!.organizationId,
        String(req.params.leadId)
      );
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async matchProperties(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await aiService.matchPropertiesWithAI(
        req.user!.organizationId,
        String(req.params.leadId)
      );
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async listInsights(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await aiService.listInsights(req.user!.organizationId, req.query as any);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async reviewInsight(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await aiService.reviewInsight(
        req.user!.organizationId,
        req.user!.userId,
        String(req.params.id),
        req.body,
        req.user!.role
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },
};
