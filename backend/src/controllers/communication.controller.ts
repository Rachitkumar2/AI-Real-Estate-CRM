import { Request, Response, NextFunction } from 'express';
import { communicationService } from '../services/communication.service';
import type { InboxQuery, LeadHistoryQuery } from '../validators/communication.validator';

export const communicationController = {
  async capabilities(req: Request, res: Response, next: NextFunction): Promise<void> { try { res.status(200).json({ success: true, data: await communicationService.capabilities(req.user!.organizationId) }); } catch (error) { next(error); } },
  async inbox(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const user = req.user!;
      const result = await communicationService.inbox(user.organizationId, req.query as unknown as InboxQuery,
        user.userId, user.role === 'AGENT' ? user.userId : undefined);
      res.json({ success: true, data: result.items, pagination: result.pagination });
    } catch (error) { next(error); }
  },
  async markRead(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const user = req.user!;
      await communicationService.markRead(user.organizationId, user.userId, req.body.messageId);
      res.json({ success: true, data: null });
    } catch (error) { next(error); }
  },
  async messageCandidates(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await communicationService.ambiguousMessageCandidates(req.user!.organizationId, String(req.params.messageId));
      res.json({ success: true, data });
    } catch (error) { next(error); }
  },
  async resolveMessage(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const user = req.user!;
      await communicationService.resolveAmbiguousMessage(user.organizationId, user.userId, String(req.params.messageId), req.body.leadId);
      res.json({ success: true, data: null });
    } catch (error) { next(error); }
  },
  async leadHistory(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const user = req.user!;
      const data = await communicationService.leadHistory(user.organizationId, String(req.params.leadId),
        req.query as LeadHistoryQuery, user.role === 'AGENT' ? user.userId : undefined);
      res.json({ success: true, data });
    } catch (error) { next(error); }
  },
};
