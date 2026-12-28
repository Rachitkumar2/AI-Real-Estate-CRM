import { Request, Response, NextFunction } from 'express';
import { callService } from '../services/call.service';

export const exotelWebhookController = {
  async callback(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await callService.handleWebhook(req.body);
      res.status(200).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  },

  async inbound(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      await callService.handleWebhook({ ...req.query, Direction: 'inbound' });
      // Passthru applets branch on the HTTP status code. The configured Exotel
      // call flow decides which Connect/IVR branch follows this acknowledgement.
      res.status(200).type('text/xml').send('<Response></Response>');
    } catch (error) {
      next(error);
    }
  },
};
