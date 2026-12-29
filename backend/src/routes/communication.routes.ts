import { Router } from 'express';
import { whatsappController } from '../controllers/whatsapp.controller';
import { smsController } from '../controllers/sms.controller';
import { authenticate } from '../middlewares/auth';
import { validate } from '../middlewares/validate';
import { sendWhatsAppSchema, whatsappLeadParamSchema } from '../validators/whatsapp.validator';
import { sendSmsSchema, smsLeadParamSchema } from '../validators/sms.validator';
import { emailController } from '../controllers/email.controller';
import { communicationController } from '../controllers/communication.controller';
import { sendEmailSchema } from '../validators/email.validator';
import { communicationLeadSchema, inboxSchema } from '../validators/communication.validator';

const router = Router();

router.get('/email/oauth/callback', emailController.callback);

router.use(authenticate);

router.get('/inbox', validate(inboxSchema), communicationController.inbox);
router.get('/capabilities', communicationController.capabilities);
router.get('/lead/:leadId', validate(communicationLeadSchema), communicationController.leadHistory);
router.get('/email/oauth/start', emailController.startOAuth);
router.get('/email/status', emailController.status);
router.post('/email/send', validate(sendEmailSchema), emailController.send);

router.post('/whatsapp/send', validate(sendWhatsAppSchema), whatsappController.send);
router.get('/whatsapp/:leadId', validate(whatsappLeadParamSchema), whatsappController.getHistory);

router.post('/sms/send', validate(sendSmsSchema), smsController.send);
router.get('/sms/:leadId', validate(smsLeadParamSchema), smsController.getHistory);

export default router;
