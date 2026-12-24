import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

function requireEnv(name) {
  const val = process.env[name];
  if (!val || val.trim() === '') {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return val;
}

export function loadConfig() {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const isProd = nodeEnv === 'production';

  const cookieSecureEnv = process.env.COOKIE_SECURE;
  const cookieSecure =
    cookieSecureEnv !== undefined ? cookieSecureEnv === 'true' : isProd;

  return {
    nodeEnv,
    isProd,
    port: Number(process.env.PORT || 4000),
    clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
    databaseUrl: requireEnv('DATABASE_URL'),
    jwtSecret: requireEnv('JWT_SECRET'),
    csrfSecret: requireEnv('CSRF_SECRET'),
    cookieSecure,
    pistonUrl: process.env.PISTON_URL || 'http://127.0.0.1:2000',
    execRateLimitMax: Number(process.env.EXEC_RATE_LIMIT_MAX || 15),
    aiProvider: (process.env.AI_PROVIDER || 'gemini').toLowerCase(),
    aiApiKey: process.env.AI_API_KEY || '',
    aiModel: process.env.AI_MODEL || 'gemini-3.5-flash-lite',
    aiRateLimitMax: Number(process.env.AI_RATE_LIMIT_MAX || 20),
    aiDailyCap: Number(process.env.AI_DAILY_CAP || 50),
    aiTimeoutMs: Number(process.env.AI_TIMEOUT_MS || 20000),
    rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000),
    rateLimitMaxRequests: Number(process.env.RATE_LIMIT_MAX_REQUESTS || 100)
  };
}
