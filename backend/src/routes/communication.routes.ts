import { Router } from 'express';
import { whatsappController } from '../controllers/whatsapp.controller';
import { smsController } from '../controllers/sms.controller';
import { UserRole } from '@prisma/client';
import { authenticate, requireRole } from '../middlewares/auth';
import { validate } from '../middlewares/validate';
import { sendWhatsAppSchema, whatsappLeadParamSchema } from '../validators/whatsapp.validator';
import { sendSmsSchema, smsLeadParamSchema } from '../validators/sms.validator';
import { emailController } from '../controllers/email.controller';
import { communicationController } from '../controllers/communication.controller';
import { sendEmailSchema } from '../validators/email.validator';
import { communicationLeadSchema, inboxMessageParamSchema, inboxReadSchema, inboxSchema, resolveInboxMessageSchema } from '../validators/communication.validator';

const router = Router();

router.get('/email/oauth/callback', emailController.callback);

router.use(authenticate);

router.get('/inbox', validate(inboxSchema), communicationController.inbox);
router.post('/inbox/read', validate(inboxReadSchema), communicationController.markRead);
router.get('/inbox/messages/:messageId/candidates', requireRole(UserRole.MANAGER), validate(inboxMessageParamSchema), communicationController.messageCandidates);
router.patch('/inbox/messages/:messageId/link', requireRole(UserRole.MANAGER), validate(resolveInboxMessageSchema), communicationController.resolveMessage);
router.get('/capabilities', communicationController.capabilities);
router.get('/lead/:leadId', validate(communicationLeadSchema), communicationController.leadHistory);
router.get('/email/oauth/start', requireRole(UserRole.MANAGER), emailController.startOAuth);
router.get('/email/status', emailController.status);
router.post('/email/sync', requireRole(UserRole.MANAGER), emailController.sync);
router.post('/email/send', validate(sendEmailSchema), emailController.send);

router.post('/whatsapp/send', validate(sendWhatsAppSchema), whatsappController.send);
router.get('/whatsapp/templates', whatsappController.templates);
router.get('/whatsapp/:leadId', validate(whatsappLeadParamSchema), whatsappController.getHistory);

router.post('/sms/send', validate(sendSmsSchema), smsController.send);
router.get('/sms/:leadId', validate(smsLeadParamSchema), smsController.getHistory);

export default router;
