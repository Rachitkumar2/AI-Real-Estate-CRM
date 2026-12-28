import { Router } from 'express';
import { whatsappController } from '../controllers/whatsapp.controller';
import { smsController } from '../controllers/sms.controller';
import { verifyTwilioSignature } from '../middlewares/twilioWebhook';
import { verifyExotelWebhook } from '../middlewares/exotelWebhook';
import { exotelWebhookController } from '../controllers/exotelWebhook.controller';

const router = Router();

router.post('/whatsapp/inbound', verifyTwilioSignature, whatsappController.inboundWebhook);
router.post('/whatsapp/status', verifyTwilioSignature, whatsappController.statusWebhook);

router.post('/sms/inbound', verifyTwilioSignature, smsController.inboundWebhook);
router.post('/sms/status', verifyTwilioSignature, smsController.statusWebhook);

router.post('/exotel/status', verifyExotelWebhook, exotelWebhookController.callback);
router.post('/exotel/inbound', verifyExotelWebhook, exotelWebhookController.callback);
router.get('/exotel/inbound', verifyExotelWebhook, exotelWebhookController.inbound);
router.post('/exotel/recording', verifyExotelWebhook, exotelWebhookController.callback);

export default router;
