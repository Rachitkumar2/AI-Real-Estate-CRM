import { Router } from 'express';
import healthRoutes from './health.routes';
import authRoutes from './auth.routes';
import leadRoutes from './lead.routes';
import propertyRoutes from './property.routes';
import taskRoutes from './task.routes';
import siteVisitRoutes from './siteVisit.routes';
import communicationRoutes from './communication.routes';
import webhookRoutes from './webhook.routes';
import callRoutes from './call.routes';
import aiRoutes from './ai.routes';
import dashboardRoutes from './dashboard.routes';
import settingsRoutes from './settings.routes';
import publicEnquiryRoutes from './publicEnquiry.routes';

const router = Router();

router.get('/', (_req, res) => {
  res.status(200).json({
    success: true,
    message: 'Real Estate CRM & Unified Communication API v1',
    endpoints: {
      health: '/api/v1/health',
      auth: '/api/v1/auth',
      leads: '/api/v1/leads',
      properties: '/api/v1/properties',
      tasks: '/api/v1/tasks',
      siteVisits: '/api/v1/site-visits',
      communications: '/api/v1/communications',
      webhooks: '/api/v1/webhooks',
      calls: '/api/v1/calls',
      ai: '/api/v1/ai',
      dashboard: '/api/v1/dashboard',
      settings: '/api/v1/settings',
    },
  });
});

router.use('/health', healthRoutes);
router.use('/auth', authRoutes);
router.use('/leads', leadRoutes);
router.use('/properties', propertyRoutes);
router.use('/tasks', taskRoutes);
router.use('/site-visits', siteVisitRoutes);
router.use('/communications', communicationRoutes);
router.use('/webhooks', webhookRoutes);
router.use('/calls', callRoutes);
router.use('/ai', aiRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/settings', settingsRoutes);
router.use('/public/enquiries', publicEnquiryRoutes);

export default router;
