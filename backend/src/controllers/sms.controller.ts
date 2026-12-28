import { Request, Response, NextFunction } from 'express';
import { smsService } from '../services/sms.service';

export const smsController = {
  async send(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const communication = await smsService.sendSms(
        req.user!.organizationId,
        req.user!.userId,
        req.body
      );
      res.status(201).json({ success: true, data: communication });
    } catch (err) {
      next(err);
    }
  },

  async getHistory(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const history = await smsService.getLeadSmsHistory(
        req.user!.organizationId,
        String(req.params.leadId)
      );
      res.status(200).json({ success: true, data: history });
    } catch (err) {
      next(err);
    }
  },

  async inboundWebhook(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      await smsService.handleInboundWebhook(req.body);
      res.status(200).type('text/xml').send('<Response></Response>');
    } catch (err) {
      next(err);
    }
  },

  async statusWebhook(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await smsService.handleStatusWebhook(req.body);
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  },
};
