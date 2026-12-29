import { Router } from 'express';
import { aiController } from '../controllers/ai.controller';
import { authenticate } from '../middlewares/auth';
import { validate } from '../middlewares/validate';
import {
  aiLeadParamSchema,
  listInsightsSchema,
  reviewInsightSchema,
  suggestReplySchema,
} from '../validators/ai.validator';

const router = Router();

router.use(authenticate);

router.get('/insights', validate(listInsightsSchema), aiController.listInsights);
router.post('/insights/:id/review', validate(reviewInsightSchema), aiController.reviewInsight);

router.post('/leads/:leadId/summary', validate(aiLeadParamSchema), aiController.summary);
router.post(
  '/leads/:leadId/extract-requirements',
  validate(aiLeadParamSchema),
  aiController.extractRequirements
);
router.post('/leads/:leadId/score', validate(aiLeadParamSchema), aiController.score);
router.post('/leads/:leadId/next-action', validate(aiLeadParamSchema), aiController.nextAction);
router.post('/leads/:leadId/suggest-reply', validate(suggestReplySchema), aiController.suggestReply);
router.post('/leads/:leadId/suggest-task', validate(aiLeadParamSchema), aiController.suggestTask);
router.post(
  '/leads/:leadId/match-properties',
  validate(aiLeadParamSchema),
  aiController.matchProperties
);

export default router;
