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
  updateLeadConsentSchema,
  resolveLeadDuplicateSchema,
} from '../validators/lead.validator';
import { propertyController } from '../controllers/property.controller';
import { getWorkspaceEnquiryLink } from '../services/publicEnquiry.service';
import {
  linkLeadPropertySchema,
  unlinkLeadPropertySchema,
} from '../validators/property.validator';

const router = Router();

router.use(authenticate);

router.post('/', validate(createLeadSchema), leadController.create);
router.get('/', validate(listLeadsSchema), leadController.list);
router.get('/enquiry-link', async (req, res, next) => {
  try {
    const data = await getWorkspaceEnquiryLink(req.user!.organizationId);
    res.json({ success: true, data });
  } catch (error) { next(error); }
});
router.post('/enquiry-link', requireRole(UserRole.MANAGER), async (req, res, next) => {
  try {
    const data = await getWorkspaceEnquiryLink(req.user!.organizationId, true);
    res.json({ success: true, data });
  } catch (error) { next(error); }
});
router.get('/:id', validate(leadIdParamSchema), leadController.getById);
router.patch('/:id', validate(updateLeadSchema), leadController.update);
router.delete('/:id', requireRole(UserRole.MANAGER), validate(leadIdParamSchema), leadController.remove);

router.patch('/:id/assign', requireRole(UserRole.MANAGER), validate(assignLeadSchema), leadController.assign);
router.get('/:id/consent', validate(leadIdParamSchema), leadController.getConsent);
router.patch('/:id/consent', validate(updateLeadConsentSchema), leadController.updateConsent);
router.patch('/:id/stage', validate(updateLeadStageSchema), leadController.updateStage);
router.post('/:id/notes', validate(addLeadNoteSchema), leadController.addNote);
router.patch('/:id/duplicate-review', requireRole(UserRole.MANAGER), validate(resolveLeadDuplicateSchema), leadController.resolveDuplicate);
router.get('/:id/activities', validate(leadIdParamSchema), leadController.getActivities);
router.get('/:id/timeline', validate(leadIdParamSchema), leadController.getTimeline);

router.post('/:id/properties', validate(linkLeadPropertySchema), propertyController.linkToLead);
router.get('/:id/properties', validate(leadIdParamSchema), propertyController.getLeadProperties);
router.delete('/:id/properties/:propertyId', validate(unlinkLeadPropertySchema), propertyController.unlinkFromLead);

export default router;
