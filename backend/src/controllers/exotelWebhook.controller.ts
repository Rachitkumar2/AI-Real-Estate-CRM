import { Request, Response, NextFunction } from 'express';
import { callService } from '../services/call.service';
import { AppError } from '../utils/AppError';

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
      const result = await callService.handleWebhook(req.query, true);
      if (result.quarantined) throw new AppError('Inbound call could not be routed', 422, 'INBOUND_CALL_UNROUTED');
      // Passthru applets branch on the HTTP status code. The configured Exotel
      // call flow decides which Connect/IVR branch follows this acknowledgement.
      res.status(200).type('text/xml').send('<Response></Response>');
    } catch (error) {
      next(error);
    }
  },

  async inboundCallback(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await callService.handleWebhook(req.body, true);
      res.status(200).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  },

  async inboundRecordingConsent(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const agreed = await callService.recordingAgreement(req.query);
      // Exotel's synchronous Passthru routes 200 and 302 to the configured branches.
      res.status(agreed ? 200 : 302).set('Cache-Control', 'no-store').end();
    } catch (error) {
      next(error);
    }
  },

  async inboundAgent(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const phone = await callService.assignedAgentNumber(req.query);
      if (!phone) throw new AppError('No assigned agent is available for this inbound call', 404, 'INBOUND_AGENT_UNAVAILABLE');
      res.status(200).set('Cache-Control', 'no-store').type('text/plain').send(phone);
    } catch (error) {
      next(error);
    }
  },
};
