import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { propertyController } from '../controllers/property.controller';
import { authenticate, requireRole } from '../middlewares/auth';
import { validate } from '../middlewares/validate';
import {
  createPropertySchema,
  listPropertiesSchema,
  matchPropertiesParamSchema,
  propertyIdParamSchema,
  updatePropertySchema,
} from '../validators/property.validator';

const router = Router();

router.use(authenticate);

// Must appear before /:id
router.get('/match/:leadId', validate(matchPropertiesParamSchema), propertyController.matchForLead);

router.post('/', validate(createPropertySchema), propertyController.create);
router.get('/', validate(listPropertiesSchema), propertyController.list);
router.get('/:id', validate(propertyIdParamSchema), propertyController.getById);
router.patch('/:id', validate(updatePropertySchema), propertyController.update);
router.delete('/:id', requireRole(UserRole.MANAGER), validate(propertyIdParamSchema), propertyController.remove);

export default router;
