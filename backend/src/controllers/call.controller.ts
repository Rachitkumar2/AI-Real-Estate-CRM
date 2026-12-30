import { Request, Response, NextFunction } from 'express';
import { callService } from '../services/call.service';

export const callController = {
  async initiate(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const call = await callService.initiateOutboundCall(req.user!.organizationId, req.user!.userId, req.body);
      res.status(201).json({ success: true, data: call });
    } catch (error) {
      next(error);
    }
  },

  async getById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const call = await callService.getCall(req.user!.organizationId, String(req.params.id));
      res.status(200).json({ success: true, data: call });
    } catch (error) {
      next(error);
    }
  },

  async getLeadCalls(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const calls = await callService.getLeadCalls(req.user!.organizationId, String(req.params.leadId));
      res.status(200).json({ success: true, data: calls });
    } catch (error) {
      next(error);
    }
  },

  async reconcile(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const call = await callService.reconcileCall(req.user!.organizationId, String(req.params.id));
      res.status(200).json({ success: true, data: call });
    } catch (error) {
      next(error);
    }
  },

  async saveNotes(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const call = await callService.saveNotes(req.user!.organizationId, String(req.params.id), req.user!.userId, req.body);
      res.status(200).json({ success: true, data: call });
    } catch (error) {
      next(error);
    }
  },

  async recording(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const recording = await callService.getRecording(req.user!.organizationId, String(req.params.id));
      res.status(200).set('Cache-Control', 'private, no-store').type(recording.contentType).send(recording.body);
    } catch (error) {
      next(error);
    }
  },
};
