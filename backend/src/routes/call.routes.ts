import { Router } from 'express';
import { callController } from '../controllers/call.controller';
import { authenticate } from '../middlewares/auth';
import { validate } from '../middlewares/validate';
import { callIdParamSchema, callLeadParamSchema, createCallSchema } from '../validators/call.validator';

const router = Router();

router.use(authenticate);
router.post('/', validate(createCallSchema), callController.initiate);
router.get('/lead/:leadId', validate(callLeadParamSchema), callController.getLeadCalls);
router.get('/:id/recording', validate(callIdParamSchema), callController.recording);
router.get('/:id', validate(callIdParamSchema), callController.getById);

export default router;
