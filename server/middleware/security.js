import crypto from 'node:crypto';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';

export function createHelmetMiddleware() {
  return helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"]
      }
    }
  });
}

export function createCorsMiddleware(clientOrigin) {
  return cors({
    origin: clientOrigin,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token']
  });
}

export function createApiLimiter(windowMs, max) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests, please try again later.' }
  });
}

export function createAuthLimiter() {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 15,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts. Please try again later.' }
  });
}

function signNonce(nonce, secret) {
  return crypto.createHmac('sha256', secret).update(nonce).digest('hex');
}

function safeEqual(a, b) {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function issueCsrfToken(config) {
  return (req, res) => {
    const nonce = crypto.randomBytes(24).toString('hex');
    const sig = signNonce(nonce, config.csrfSecret);
    const token = `${nonce}.${sig}`;

    res.cookie('cs_csrf', nonce, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.cookieSecure,
      path: '/'
    });

    res.json({ csrfToken: token });
  };
}

export function csrfProtection(config) {
  const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

  return (req, res, next) => {
    if (safeMethods.has(req.method)) {
      return next();
    }

    const cookieNonce = req.cookies?.cs_csrf;
    const headerToken = req.get('X-CSRF-Token');

    if (!cookieNonce || !headerToken || !headerToken.includes('.')) {
      return res.status(403).json({ error: 'Invalid or missing CSRF token.' });
    }

    const [nonce, sig] = headerToken.split('.');
    if (!nonce || !sig || !safeEqual(nonce, cookieNonce)) {
      return res.status(403).json({ error: 'CSRF token mismatch.' });
    }

    const expectedSig = signNonce(nonce, config.csrfSecret);
    if (!safeEqual(sig, expectedSig)) {
      return res.status(403).json({ error: 'Invalid CSRF signature.' });
    }

    return next();
  };
}
