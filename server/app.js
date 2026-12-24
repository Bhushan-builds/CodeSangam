import express from 'express';
import cookieParser from 'cookie-parser';
import {
  createApiLimiter,
  createCorsMiddleware,
  createHelmetMiddleware,
  csrfProtection,
  issueCsrfToken
} from './middleware/security.js';
import { createAuthRoutes } from './routes/authRoutes.js';
import { createRoomRoutes } from './routes/roomRoutes.js';
import { HttpError } from './services/authService.js';

export function createApp(config, options = {}) {
  const app = express();

  app.set('trust proxy', 1);
  app.use(createHelmetMiddleware());
  app.use(createCorsMiddleware(config.clientOrigin));
  app.use(express.json({ limit: '64kb' }));
  app.use(cookieParser());

  if (!options.disableRateLimit) {
    app.use('/api', createApiLimiter(config.rateLimitWindowMs, config.rateLimitMaxRequests));
  }

  app.get('/api/health', (req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/csrf-token', issueCsrfToken(config));
  app.use('/api', csrfProtection(config));

  app.use('/api/auth', createAuthRoutes(config, options));
  app.use('/api/rooms', createRoomRoutes(config, options));

  app.use((err, req, res, next) => {
    const status = err.status || 500;
    const isKnownHttpError = err instanceof HttpError || status < 500;
    const message = isKnownHttpError ? err.message : 'Internal server error.';
    if (status >= 500 && config.nodeEnv !== 'test') {
      console.error(err);
    }
    res.status(status).json({ error: message });
  });

  return app;
}
