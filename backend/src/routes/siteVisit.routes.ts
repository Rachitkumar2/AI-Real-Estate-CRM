import { Router } from 'express';
import { siteVisitController } from '../controllers/siteVisit.controller';
import { authenticate } from '../middlewares/auth';
import { validate } from '../middlewares/validate';
import {
  cancelSiteVisitSchema,
  createSiteVisitSchema,
  listSiteVisitsSchema,
  siteVisitIdParamSchema,
  updateSiteVisitSchema,
} from '../validators/siteVisit.validator';

const router = Router();

router.use(authenticate);

router.post('/', validate(createSiteVisitSchema), siteVisitController.create);
router.get('/', validate(listSiteVisitsSchema), siteVisitController.list);
router.get('/:id', validate(siteVisitIdParamSchema), siteVisitController.getById);
router.patch('/:id', validate(updateSiteVisitSchema), siteVisitController.update);
router.patch('/:id/cancel', validate(cancelSiteVisitSchema), siteVisitController.cancel);

export default router;
