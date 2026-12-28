import { Router } from 'express';
import { whatsappController } from '../controllers/whatsapp.controller';
import { smsController } from '../controllers/sms.controller';
import { verifyTwilioSignature } from '../middlewares/twilioWebhook';

const router = Router();

router.post('/whatsapp/inbound', verifyTwilioSignature, whatsappController.inboundWebhook);
router.post('/whatsapp/status', verifyTwilioSignature, whatsappController.statusWebhook);

router.post('/sms/inbound', verifyTwilioSignature, smsController.inboundWebhook);
router.post('/sms/status', verifyTwilioSignature, smsController.statusWebhook);

export default router;
