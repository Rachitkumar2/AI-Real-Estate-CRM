import { Request, Response, NextFunction } from 'express';
import { whatsappService } from '../services/whatsapp.service';
import { logger } from '../config/logger';

export const whatsappController = {
  async templates(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      res.json({ success: true, data: await whatsappService.listProviderTemplates(req.user!.organizationId) });
    } catch (error) {
      next(error);
    }
  },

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
      const result = await whatsappService.handleInboundWebhook(req.body);
      if (!result.duplicate && result.quarantined) {
        logger.warn({ requestId: req.id, webhookEventId: result.eventId, reason: result.reason }, 'Inbound WhatsApp message quarantined');
      }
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
