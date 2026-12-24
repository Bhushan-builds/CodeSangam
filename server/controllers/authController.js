import jwt from 'jsonwebtoken';
import * as authService from '../services/authService.js';
import { SESSION_COOKIE_NAME } from '../middleware/auth.js';
import { disconnectUserAllRooms } from '../services/yjsService.js';
import { disconnectChatUserAllRooms } from '../services/chatWsService.js';

function setSessionCookie(res, user, config) {
  const token = jwt.sign(
    {
      sub: user.id,
      username: user.username,
      email: user.email
    },
    config.jwtSecret,
    { expiresIn: '7d' }
  );

  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/'
  });
}

export function createAuthController(config) {
  return {
    async signup(req, res, next) {
      try {
        const user = await authService.signup(req.body);
        setSessionCookie(res, user, config);
        res.status(201).json({ user });
      } catch (err) {
        next(err);
      }
    },

    async login(req, res, next) {
      try {
        const user = await authService.login(req.body);
        setSessionCookie(res, user, config);
        res.json({ user });
      } catch (err) {
        next(err);
      }
    },

    logout(req, res) {
      const token = req.cookies?.[SESSION_COOKIE_NAME];
      if (token) {
        try {
          const payload = jwt.verify(token, config.jwtSecret);
          if (payload && typeof payload.sub === 'string') {
            disconnectUserAllRooms(payload.sub);
            disconnectChatUserAllRooms(payload.sub);
          }
        } catch {
          // Ignore invalid/expired token on logout
        }
      }
      res.clearCookie(SESSION_COOKIE_NAME, {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.cookieSecure,
        path: '/'
      });
      res.json({ ok: true });
    },

    async me(req, res, next) {
      try {
        const user = await authService.getUserById(req.user.id);
        if (!user) {
          return res.status(401).json({ error: 'Session user no longer exists.' });
        }
        return res.json({ user });
      } catch (err) {
        return next(err);
      }
    }
  };
}
