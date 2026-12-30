import { Request, Response, NextFunction } from 'express';
import { propertyService } from '../services/property.service';

export const propertyController = {
  async create(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const property = await propertyService.createProperty(req.user!.organizationId, req.body);
      res.status(201).json({ success: true, data: property });
    } catch (err) {
      next(err);
    }
  },

  async list(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await propertyService.listProperties(req.user!.organizationId, req.query);
      res.status(200).json({ success: true, data: result.items, pagination: result.pagination });
    } catch (err) {
      next(err);
    }
  },

  async getById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const property = await propertyService.getPropertyById(
        req.user!.organizationId,
        String(req.params.id)
      );
      res.status(200).json({ success: true, data: property });
    } catch (err) {
      next(err);
    }
  },

  async update(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const property = await propertyService.updateProperty(
        req.user!.organizationId,
        String(req.params.id),
        req.body
      );
      res.status(200).json({ success: true, data: property });
    } catch (err) {
      next(err);
    }
  },

  async remove(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      await propertyService.deleteProperty(req.user!.organizationId, String(req.params.id));
      res.status(200).json({ success: true, message: 'Property deleted successfully' });
    } catch (err) {
      next(err);
    }
  },

  async matchForLead(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await propertyService.matchPropertiesForLead(
        req.user!.organizationId,
        String(req.params.leadId),
        req.query.requirementsOnly === 'true'
      );
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  },

  async linkToLead(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const linked = await propertyService.linkPropertyToLead(
        req.user!.organizationId,
        String(req.params.id),
        req.user!.userId,
        req.body
      );
      res.status(201).json({ success: true, data: linked });
    } catch (err) {
      next(err);
    }
  },

  async getLeadProperties(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const items = await propertyService.getLeadProperties(
        req.user!.organizationId,
        String(req.params.id)
      );
      res.status(200).json({ success: true, data: items });
    } catch (err) {
      next(err);
    }
  },

  async unlinkFromLead(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      await propertyService.unlinkPropertyFromLead(
        req.user!.organizationId,
        String(req.params.id),
        String(req.params.propertyId)
      );
      res.status(200).json({ success: true, message: 'Property removed from lead shortlist' });
    } catch (err) {
      next(err);
    }
  },
};
