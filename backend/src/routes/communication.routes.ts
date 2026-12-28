import { Router } from 'express';
import { whatsappController } from '../controllers/whatsapp.controller';
import { smsController } from '../controllers/sms.controller';
import { authenticate } from '../middlewares/auth';
import { validate } from '../middlewares/validate';
import { sendWhatsAppSchema, whatsappLeadParamSchema } from '../validators/whatsapp.validator';
import { sendSmsSchema, smsLeadParamSchema } from '../validators/sms.validator';

const router = Router();

router.use(authenticate);

router.post('/whatsapp/send', validate(sendWhatsAppSchema), whatsappController.send);
router.get('/whatsapp/:leadId', validate(whatsappLeadParamSchema), whatsappController.getHistory);

router.post('/sms/send', validate(sendSmsSchema), smsController.send);
router.get('/sms/:leadId', validate(smsLeadParamSchema), smsController.getHistory);

export default router;
