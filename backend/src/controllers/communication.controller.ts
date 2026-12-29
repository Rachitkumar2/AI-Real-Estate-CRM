import { Request, Response, NextFunction } from 'express';
import { communicationService } from '../services/communication.service';

export const communicationController = {
  async capabilities(req: Request, res: Response, next: NextFunction): Promise<void> { try { res.status(200).json({ success: true, data: await communicationService.capabilities(req.user!.organizationId) }); } catch (error) { next(error); } },
  async inbox(req: Request, res: Response, next: NextFunction): Promise<void> { try { const result = await communicationService.inbox(req.user!.organizationId, req.query as any); res.status(200).json({ success: true, data: result.items, pagination: result.pagination }); } catch (error) { next(error); } },
  async leadHistory(req: Request, res: Response, next: NextFunction): Promise<void> { try { res.status(200).json({ success: true, data: await communicationService.leadHistory(req.user!.organizationId, String(req.params.leadId)) }); } catch (error) { next(error); } },
};
