import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { settingsController } from '../controllers/settings.controller';
import { authenticate, requireRole } from '../middlewares/auth';
import { validate } from '../middlewares/validate';
import { changePasswordSchema, createAgentSchema, setAgentStatusSchema, updateAgentSchema, updateWorkspaceSchema } from '../validators/settings.validator';

const router = Router();
router.use(authenticate);
router.patch('/password', requireRole(UserRole.AGENT), validate(changePasswordSchema), settingsController.changePassword);

router.use(requireRole(UserRole.MANAGER));
router.patch('/workspace', validate(updateWorkspaceSchema), settingsController.updateWorkspace);
router.get('/users', settingsController.listUsers);
router.post('/users', validate(createAgentSchema), settingsController.createAgent);
router.patch('/users/:id', validate(updateAgentSchema), settingsController.updateAgent);
router.patch('/users/:id/status', validate(setAgentStatusSchema), settingsController.setAgentStatus);

export default router;
