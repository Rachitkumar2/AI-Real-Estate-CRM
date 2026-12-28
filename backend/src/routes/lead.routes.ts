import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { leadController } from '../controllers/lead.controller';
import { authenticate, requireRole } from '../middlewares/auth';
import { validate } from '../middlewares/validate';
import {
  addLeadNoteSchema,
  assignLeadSchema,
  createLeadSchema,
  leadIdParamSchema,
  listLeadsSchema,
  updateLeadSchema,
  updateLeadStageSchema,
} from '../validators/lead.validator';
import { propertyController } from '../controllers/property.controller';
import {
  linkLeadPropertySchema,
  unlinkLeadPropertySchema,
} from '../validators/property.validator';

const router = Router();

router.use(authenticate);

router.post('/', validate(createLeadSchema), leadController.create);
router.get('/', validate(listLeadsSchema), leadController.list);
router.get('/:id', validate(leadIdParamSchema), leadController.getById);
router.patch('/:id', validate(updateLeadSchema), leadController.update);
router.delete('/:id', requireRole(UserRole.MANAGER), validate(leadIdParamSchema), leadController.remove);

router.patch('/:id/assign', validate(assignLeadSchema), leadController.assign);
router.patch('/:id/stage', validate(updateLeadStageSchema), leadController.updateStage);
router.post('/:id/notes', validate(addLeadNoteSchema), leadController.addNote);
router.get('/:id/activities', validate(leadIdParamSchema), leadController.getActivities);
router.get('/:id/timeline', validate(leadIdParamSchema), leadController.getTimeline);

router.post('/:id/properties', validate(linkLeadPropertySchema), propertyController.linkToLead);
router.get('/:id/properties', validate(leadIdParamSchema), propertyController.getLeadProperties);
router.delete('/:id/properties/:propertyId', validate(unlinkLeadPropertySchema), propertyController.unlinkFromLead);

export default router;
