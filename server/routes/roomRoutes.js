import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { roomController } from '../controllers/roomController.js';
import { createExecutionController } from '../controllers/executionController.js';
import { createAiController } from '../controllers/aiController.js';
import { fileController } from '../controllers/fileController.js';
import { requireAuth } from '../middleware/auth.js';
import {
  requireRoomMember,
  requireRoomOwner,
  requireRoomEditor,
  requireRoomActive
} from '../middleware/roomAuth.js';
import { validateBody, validateParams } from '../middleware/validate.js';
import { MAX_CODE_LENGTH, MAX_STDIN_LENGTH } from '../services/executionService.js';
import { MAX_AI_CODE_LENGTH, MAX_AI_ERROR_LENGTH } from '../services/aiService.js';

const createRoomSchema = z.object({
  title: z
    .string()
    .trim()
    .min(2, 'Room title must be at least 2 characters.')
    .max(80, 'Room title must be at most 80 characters.'),
  language: z.enum(['python', 'cpp']).default('python')
});

const joinRoomSchema = z.object({
  inviteToken: z.string().trim().min(16, 'Invalid invite token.').max(128)
});

const roomIdParamSchema = z.object({
  roomId: z.string().uuid('Invalid room ID.')
});

const memberParamSchema = z.object({
  roomId: z.string().uuid('Invalid room ID.'),
  userId: z.string().uuid('Invalid user ID.')
});

const fileParamSchema = z.object({
  roomId: z.string().uuid('Invalid room ID.'),
  fileId: z.string().uuid('Invalid file ID.')
});

const fileNameSchema = z.object({
  name: z.string().trim().min(1, 'Path is required.').max(240),
  isFolder: z.boolean().optional().default(false)
});

const executeSchema = z.object({
  fileId: z.string().uuid().optional(),
  language: z.enum(['python', 'cpp']),
  code: z
    .string()
    .min(1, 'Code cannot be empty.')
    .max(MAX_CODE_LENGTH, `Code exceeds ${MAX_CODE_LENGTH} character limit.`),
  stdin: z
    .string()
    .max(MAX_STDIN_LENGTH, `Input exceeds ${MAX_STDIN_LENGTH} character limit.`)
    .optional()
    .default('')
});

const aiSchema = z.object({
  action: z.enum(['explain_error', 'suggest_fix', 'review_code']),
  language: z.enum(['python', 'cpp']),
  code: z
    .string()
    .min(1, 'Code cannot be empty.')
    .max(MAX_AI_CODE_LENGTH, `Code exceeds ${MAX_AI_CODE_LENGTH} character limit for AI review.`),
  errorText: z
    .string()
    .max(MAX_AI_ERROR_LENGTH, `Error text exceeds ${MAX_AI_ERROR_LENGTH} character limit.`)
    .optional()
    .default('')
});

export function createRoomRoutes(config, options = {}) {
  const router = Router();
  const auth = requireAuth(config);
  const execController = createExecutionController(config);
  const aiController = createAiController(config, options);
  const execLimiter = options.disableRateLimit
    ? (req, res, next) => next()
    : rateLimit({
        windowMs: 15 * 60 * 1000,
        max: config.execRateLimitMax,
        keyGenerator: (req) => req.user?.id || req.ip,
        standardHeaders: true,
        legacyHeaders: false,
        message: { error: 'Execution rate limit reached. Please wait before running again.' }
      });

  const aiLimiter = options.disableRateLimit
    ? (req, res, next) => next()
    : rateLimit({
        windowMs: 15 * 60 * 1000,
        max: config.aiRateLimitMax,
        keyGenerator: (req) => req.user?.id || req.ip,
        standardHeaders: true,
        legacyHeaders: false,
        message: { error: 'AI rate limit reached. Please wait before sending more requests.' }
      });

  router.use(auth);

  router.get('/', roomController.list);
  router.post('/', validateBody(createRoomSchema), roomController.create);
  router.post('/join', validateBody(joinRoomSchema), roomController.join);

  router.get(
    '/:roomId',
    validateParams(roomIdParamSchema),
    requireRoomMember,
    roomController.getOne
  );

  router.post(
    '/:roomId/invite/reset',
    validateParams(roomIdParamSchema),
    requireRoomMember,
    requireRoomOwner,
    requireRoomActive,
    roomController.resetInvite
  );

  router.post(
    '/:roomId/complete',
    validateParams(roomIdParamSchema),
    requireRoomMember,
    requireRoomOwner,
    roomController.complete
  );

  router.post(
    '/:roomId/reopen',
    validateParams(roomIdParamSchema),
    requireRoomMember,
    requireRoomOwner,
    roomController.reopen
  );

  router.post(
    '/:roomId/leave',
    validateParams(roomIdParamSchema),
    requireRoomMember,
    roomController.leave
  );

  router.delete(
    '/:roomId',
    validateParams(roomIdParamSchema),
    requireRoomMember,
    requireRoomOwner,
    roomController.remove
  );

  router.get(
    '/:roomId/export',
    validateParams(roomIdParamSchema),
    requireRoomMember,
    roomController.exportZip
  );

  router.delete(
    '/:roomId/members/:userId',
    validateParams(memberParamSchema),
    requireRoomMember,
    requireRoomOwner,
    roomController.removeMember
  );

  router.post(
    '/:roomId/execute',
    validateParams(roomIdParamSchema),
    requireRoomMember,
    execLimiter,
    validateBody(executeSchema),
    execController.run
  );

  router.post(
    '/:roomId/ai',
    validateParams(roomIdParamSchema),
    requireRoomMember,
    aiLimiter,
    validateBody(aiSchema),
    aiController.assist
  );

  router.get(
    '/:roomId/files',
    validateParams(roomIdParamSchema),
    requireRoomMember,
    fileController.list
  );

  router.post(
    '/:roomId/files',
    validateParams(roomIdParamSchema),
    requireRoomMember,
    requireRoomEditor,
    requireRoomActive,
    validateBody(fileNameSchema),
    fileController.create
  );

  router.patch(
    '/:roomId/files/:fileId',
    validateParams(fileParamSchema),
    requireRoomMember,
    requireRoomEditor,
    requireRoomActive,
    validateBody(fileNameSchema),
    fileController.rename
  );

  router.delete(
    '/:roomId/files/:fileId',
    validateParams(fileParamSchema),
    requireRoomMember,
    requireRoomEditor,
    requireRoomActive,
    fileController.remove
  );

  router.post(
    '/:roomId/files/:fileId/save',
    validateParams(fileParamSchema),
    requireRoomMember,
    requireRoomEditor,
    requireRoomActive,
    fileController.save
  );

  return router;
}
