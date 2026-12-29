import { Request, Response, NextFunction } from 'express';
import { dashboardService } from '../services/dashboard.service';
import { DashboardFilterInput } from '../repositories/dashboard.repository';

const parseFilters = (query: Record<string, any>): DashboardFilterInput => ({
  startDate: query.startDate ? new Date(String(query.startDate)) : undefined,
  endDate: query.endDate ? new Date(String(query.endDate)) : undefined,
  ownerId: query.ownerId ? String(query.ownerId) : undefined,
  source: query.source || undefined,
  location: query.location ? String(query.location) : undefined,
});

export const dashboardController = {
  async analytics(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await dashboardService.getAnalytics(
        req.user!.organizationId,
        req.user!.role,
        req.user!.userId,
        parseFilters(req.query)
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async overview(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await dashboardService.getAnalytics(
        req.user!.organizationId,
        req.user!.role,
        req.user!.userId,
        parseFilters(req.query)
      );
      res.status(200).json({ success: true, data: { kpis: data.kpis, conversion: data.conversion } });
    } catch (err) {
      next(err);
    }
  },

  async leadFunnel(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await dashboardService.getAnalytics(
        req.user!.organizationId,
        req.user!.role,
        req.user!.userId,
        parseFilters(req.query)
      );
      res.status(200).json({ success: true, data: data.funnel });
    } catch (err) {
      next(err);
    }
  },

  async leadsBySource(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await dashboardService.getAnalytics(
        req.user!.organizationId,
        req.user!.role,
        req.user!.userId,
        parseFilters(req.query)
      );
      res.status(200).json({ success: true, data: data.leadsBySource });
    } catch (err) {
      next(err);
    }
  },

  async leadsByLocation(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await dashboardService.getAnalytics(
        req.user!.organizationId,
        req.user!.role,
        req.user!.userId,
        parseFilters(req.query)
      );
      res.status(200).json({
        success: true,
        data: { leadsByLocation: data.leadsByLocation, propertiesByLocation: data.propertiesByLocation },
      });
    } catch (err) {
      next(err);
    }
  },

  async communicationTrends(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await dashboardService.getAnalytics(
        req.user!.organizationId,
        req.user!.role,
        req.user!.userId,
        parseFilters(req.query)
      );
      res.status(200).json({ success: true, data: data.communications });
    } catch (err) {
      next(err);
    }
  },

  async agentPerformance(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await dashboardService.getAnalytics(
        req.user!.organizationId,
        req.user!.role,
        req.user!.userId,
        parseFilters(req.query)
      );
      res.status(200).json({ success: true, data: data.agentPerformance });
    } catch (err) {
      next(err);
    }
  },

  async followUps(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await dashboardService.getAnalytics(
        req.user!.organizationId,
        req.user!.role,
        req.user!.userId,
        parseFilters(req.query)
      );
      res.status(200).json({ success: true, data: data.followUps });
    } catch (err) {
      next(err);
    }
  },

  async aiInsights(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await dashboardService.getAnalytics(
        req.user!.organizationId,
        req.user!.role,
        req.user!.userId,
        parseFilters(req.query)
      );
      res.status(200).json({ success: true, data: data.aiInsights });
    } catch (err) {
      next(err);
    }
  },
};
