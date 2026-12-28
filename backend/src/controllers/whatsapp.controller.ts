import { Request, Response, NextFunction } from 'express';
import { whatsappService } from '../services/whatsapp.service';

export const whatsappController = {
  async send(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const communication = await whatsappService.sendWhatsAppMessage(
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
      const history = await whatsappService.getLeadWhatsAppHistory(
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
      await whatsappService.handleInboundWebhook(req.body);
      res.status(200).type('text/xml').send('<Response></Response>');
    } catch (err) {
      next(err);
    }
  },

  async statusWebhook(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await whatsappService.handleStatusWebhook(req.body);
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  },
};
