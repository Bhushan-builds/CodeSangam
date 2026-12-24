import { Router } from 'express';
import { z } from 'zod';
import { createAuthController } from '../controllers/authController.js';
import { requireAuth } from '../middleware/auth.js';
import { createAuthLimiter } from '../middleware/security.js';
import { validateBody } from '../middleware/validate.js';

const signupSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters.')
    .max(30, 'Username must be at most 30 characters.')
    .regex(/^[a-zA-Z0-9_-]+$/, 'Username may only contain letters, numbers, _ and -.'),
  email: z.string().trim().email('Please provide a valid email address.').max(255),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(128, 'Password is too long.')
});

const loginSchema = z.object({
  email: z.string().trim().email('Invalid email or password.').max(255),
  password: z.string().min(1, 'Invalid email or password.').max(128)
});

export function createAuthRoutes(config, options = {}) {
  const router = Router();
  const controller = createAuthController(config);
  const authLimiter = options.disableRateLimit
    ? (req, res, next) => next()
    : createAuthLimiter();

  router.post('/signup', authLimiter, validateBody(signupSchema), controller.signup);
  router.post('/login', authLimiter, validateBody(loginSchema), controller.login);
  router.post('/logout', controller.logout);
  router.get('/me', requireAuth(config), controller.me);

  return router;
}
