import { Router } from 'express';
import { dashboardController } from '../controllers/dashboard.controller';
import { authenticate } from '../middlewares/auth';
import { validate } from '../middlewares/validate';
import { dashboardFilterSchema } from '../validators/dashboard.validator';

const router = Router();

router.use(authenticate);

router.get('/analytics', validate(dashboardFilterSchema), dashboardController.analytics);
router.get('/overview', validate(dashboardFilterSchema), dashboardController.overview);
router.get('/lead-funnel', validate(dashboardFilterSchema), dashboardController.leadFunnel);
router.get('/leads-by-source', validate(dashboardFilterSchema), dashboardController.leadsBySource);
router.get('/leads-by-location', validate(dashboardFilterSchema), dashboardController.leadsByLocation);
router.get('/communication-trends', validate(dashboardFilterSchema), dashboardController.communicationTrends);
router.get('/agent-performance', validate(dashboardFilterSchema), dashboardController.agentPerformance);
router.get('/follow-ups', validate(dashboardFilterSchema), dashboardController.followUps);
router.get('/ai-insights', validate(dashboardFilterSchema), dashboardController.aiInsights);

export default router;
