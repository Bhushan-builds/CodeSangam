import jwt from 'jsonwebtoken';

export const SESSION_COOKIE_NAME = 'cs_session';

export function requireAuth(config) {
  return (req, res, next) => {
    const token = req.cookies?.[SESSION_COOKIE_NAME];
    if (!token) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    try {
      const payload = jwt.verify(token, config.jwtSecret);
      if (!payload || typeof payload.sub !== 'string') {
        return res.status(401).json({ error: 'Invalid session.' });
      }
      req.user = {
        id: payload.sub,
        username: payload.username,
        email: payload.email
      };
      return next();
    } catch {
      return res.status(401).json({ error: 'Session expired or invalid.' });
    }
  };
}
