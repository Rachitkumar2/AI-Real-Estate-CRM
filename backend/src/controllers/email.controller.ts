import { Request, Response, NextFunction } from 'express';
import { gmailService } from '../services/gmail.service';

export const emailController = {
  startOAuth(req: Request, res: Response, next: NextFunction): void { try { res.status(200).json({ success: true, data: { authorizationUrl: gmailService.authorizationUrl(req.user!.organizationId, req.user!.userId) } }); } catch (error) { next(error); } },
  async callback(req: Request, res: Response): Promise<void> { try { const result = await gmailService.completeAuthorization(String(req.query.code ?? ''), String(req.query.state ?? '')); res.status(200).send(`<html><body><h2>Gmail connected</h2><p>${result.emailAddress}</p><p>You may close this window.</p></body></html>`); } catch (error: any) { res.status(error?.statusCode ?? 500).send(`<html><body><h2>Gmail connection failed</h2><p>${error?.message ?? 'Unable to connect Gmail'}</p></body></html>`); } },
  async send(req: Request, res: Response, next: NextFunction): Promise<void> { try { const result = await gmailService.sendEmail(req.user!.organizationId, req.user!.userId, req.body); res.status(201).json({ success: true, data: result }); } catch (error) { next(error); } },
  async status(req: Request, res: Response, next: NextFunction): Promise<void> { try { const connection = await gmailService.getConnection(req.user!.organizationId); res.status(200).json({ success: true, data: connection ? { connected: true, emailAddress: connection.emailAddress } : { connected: false } }); } catch (error) { next(error); } },
};
