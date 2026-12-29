import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { taskController } from '../controllers/task.controller';
import { authenticate, requireRole } from '../middlewares/auth';
import { validate } from '../middlewares/validate';
import {
  assignTaskSchema,
  createTaskSchema,
  listTasksSchema,
  taskIdParamSchema,
  updateTaskSchema,
} from '../validators/task.validator';

const router = Router();

router.use(authenticate);

router.post('/', requireRole(UserRole.MANAGER), validate(createTaskSchema), taskController.create);
router.get('/', validate(listTasksSchema), taskController.list);
router.get('/assignees', requireRole(UserRole.MANAGER), taskController.listAssignees);
router.get('/:id', validate(taskIdParamSchema), taskController.getById);
router.patch('/:id', validate(updateTaskSchema), taskController.update);
router.patch('/:id/complete', validate(taskIdParamSchema), taskController.complete);
router.patch('/:id/assign', requireRole(UserRole.MANAGER), validate(assignTaskSchema), taskController.assign);
router.delete('/:id', requireRole(UserRole.MANAGER), validate(taskIdParamSchema), taskController.remove);

export default router;
