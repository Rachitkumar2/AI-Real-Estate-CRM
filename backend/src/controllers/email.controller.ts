import { Request, Response, NextFunction } from 'express';
import { env } from '../config/env';
import { gmailService } from '../services/gmail.service';
import { syncGmailInbound } from '../services/gmailInbound.service';

const frontendBaseUrl = () => env.CORS_ORIGIN.split(',')[0].trim().replace(/\/$/, '') || 'http://localhost:5173';

export const emailController = {
  startOAuth(req: Request, res: Response, next: NextFunction): void { try { res.status(200).json({ success: true, data: { authorizationUrl: gmailService.authorizationUrl(req.user!.organizationId, req.user!.userId) } }); } catch (error) { next(error); } },
  async callback(req: Request, res: Response): Promise<void> {
    const base = frontendBaseUrl();
    try {
      await gmailService.completeAuthorization(String(req.query.code ?? ''), String(req.query.state ?? ''));
      res.redirect(302, `${base}/inbox?gmail=connected`);
    } catch {
      res.redirect(302, `${base}/inbox?gmail=error`);
    }
  },
  async send(req: Request, res: Response, next: NextFunction): Promise<void> { try { const result = await gmailService.sendEmail(req.user!.organizationId, req.user!.userId, req.body); res.status(201).json({ success: true, data: result }); } catch (error) { next(error); } },
  async status(req: Request, res: Response, next: NextFunction): Promise<void> { try { const connection = await gmailService.getConnection(req.user!.organizationId); res.status(200).json({ success: true, data: connection ? { connected: true, emailAddress: connection.emailAddress } : { connected: false } }); } catch (error) { next(error); } },
  async sync(req: Request, res: Response, next: NextFunction): Promise<void> {
    try { res.json({ success: true, data: await syncGmailInbound(req.user!.organizationId) }); }
    catch (error) { next(error); }
  },
};
