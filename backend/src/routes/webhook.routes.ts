import { Router } from 'express';
import { whatsappController } from '../controllers/whatsapp.controller';
import { smsController } from '../controllers/sms.controller';
import { verifyTwilioSignature } from '../middlewares/twilioWebhook';
import { verifyExotelWebhook } from '../middlewares/exotelWebhook';
import { exotelWebhookController } from '../controllers/exotelWebhook.controller';
import { z } from 'zod';
import { env } from '../config/env';
import { validate } from '../middlewares/validate';
import { AppError } from '../utils/AppError';
import { siteVisitReminderService } from '../services/siteVisitReminder.service';

const router = Router();

router.post('/whatsapp/inbound', verifyTwilioSignature, whatsappController.inboundWebhook);
router.post('/whatsapp/status', verifyTwilioSignature, whatsappController.statusWebhook);

router.post('/sms/inbound', verifyTwilioSignature, smsController.inboundWebhook);
router.post('/sms/status', verifyTwilioSignature, smsController.statusWebhook);

router.post('/reminders/:id/status', verifyTwilioSignature, validate({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({ AccountSid: z.string(), MessageSid: z.string().regex(/^(SM|MM)[a-f\d]{32}$/i),
    MessageStatus: z.string().max(30), ErrorCode: z.string().regex(/^\d{1,10}$/).optional() }),
}), async (req, res, next) => {
  try {
    if (req.body.AccountSid !== env.TWILIO_ACCOUNT_SID) {
      throw new AppError('Unexpected provider account', 403, 'INVALID_PROVIDER_ACCOUNT');
    }
    await siteVisitReminderService.processStatus(String(req.params.id), req.body.MessageSid,
      req.body.MessageStatus.toLowerCase(), req.body.ErrorCode);
    res.sendStatus(204);
  } catch (error) {
    next(error);
  }
});

router.post('/exotel/status', verifyExotelWebhook, exotelWebhookController.callback);
router.post('/exotel/inbound', verifyExotelWebhook, exotelWebhookController.inboundCallback);
router.get('/exotel/inbound', verifyExotelWebhook, exotelWebhookController.inbound);
router.get('/exotel/inbound/recording-consent', verifyExotelWebhook, exotelWebhookController.inboundRecordingConsent);
router.get('/exotel/inbound/agent', verifyExotelWebhook, exotelWebhookController.inboundAgent);
router.post('/exotel/recording', verifyExotelWebhook, exotelWebhookController.callback);

export default router;
