import { WebSocketServer } from 'ws';
import jwt from 'jsonwebtoken';
import { query } from '../config/db.js';
import { SESSION_COOKIE_NAME } from '../middleware/auth.js';
import { getRecentMessages, saveMessage, MAX_CHAT_LENGTH } from './chatService.js';

const MAX_CHAT_PAYLOAD_BYTES = 4096;
const CHAT_RATE_WINDOW_MS = 10_000;
const CHAT_RATE_MAX_MSGS = 10;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// roomId -> Set<ws>
const chatRooms = new Map();
// userId -> number[] (timestamps)
const userMessageTimestamps = new Map();
let activeChatWss = null;

function parseCookies(cookieHeader = '') {
  const result = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    result[key] = val;
  }
  return result;
}

function rejectUpgrade(socket, statusCode, message) {
  socket.write(
    `HTTP/1.1 ${statusCode} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`
  );
  socket.destroy();
}

function sendJson(ws, payload) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function isRateLimited(userId, maxMsgs = CHAT_RATE_MAX_MSGS, windowMs = CHAT_RATE_WINDOW_MS) {
  const now = Date.now();
  const prev = userMessageTimestamps.get(userId) || [];
  const recent = prev.filter((ts) => now - ts < windowMs);
  if (recent.length >= maxMsgs) {
    userMessageTimestamps.set(userId, recent);
    return true;
  }
  recent.push(now);
  userMessageTimestamps.set(userId, recent);
  return false;
}

export function broadcastRoomEvent(roomId, eventPayload) {
  const conns = chatRooms.get(roomId);
  if (!conns) return;
  for (const client of conns) {
    sendJson(client, eventPayload);
  }
}

export function disconnectChatUserFromRoom(roomId, userId, code = 4003, reason = 'Removed from room') {
  if (activeChatWss) {
    for (const ws of activeChatWss.clients) {
      if (ws.roomId === roomId && ws.user?.id === userId) {
        ws.revoked = true;
        ws.close(code, reason);
      }
    }
  }
  const conns = chatRooms.get(roomId);
  if (!conns) return;
  for (const ws of conns) {
    if (ws.user?.id === userId) {
      ws.revoked = true;
      ws.close(code, reason);
    }
  }
}

export function disconnectChatUserAllRooms(userId, code = 4001, reason = 'Logged out') {
  if (activeChatWss) {
    for (const ws of activeChatWss.clients) {
      if (ws.user?.id === userId) {
        ws.revoked = true;
        ws.close(code, reason);
      }
    }
  }
  for (const conns of chatRooms.values()) {
    for (const ws of conns) {
      if (ws.user?.id === userId) {
        ws.revoked = true;
        ws.close(code, reason);
      }
    }
  }
}

export function attachChatWebSocket(httpServer, config, options = {}) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_CHAT_PAYLOAD_BYTES
  });
  activeChatWss = wss;

  const rateMax = options.chatRateMax || CHAT_RATE_MAX_MSGS;
  const rateWindowMs = options.chatRateWindowMs || CHAT_RATE_WINDOW_MS;

  httpServer.on('upgrade', async (req, socket, head) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (!url.pathname.startsWith('/ws/chat/')) {
        return;
      }

      const origin = req.headers.origin;
      if (!origin || origin !== config.clientOrigin) {
        return rejectUpgrade(socket, 403, 'Forbidden Origin');
      }

      const match = url.pathname.match(/^\/ws\/chat\/([^/]+)$/);
      if (!match) {
        return rejectUpgrade(socket, 404, 'Not Found');
      }
      const roomId = match[1];
      if (!UUID_RE.test(roomId)) {
        return rejectUpgrade(socket, 400, 'Bad Room ID');
      }

      const cookies = parseCookies(req.headers.cookie);
      const token = cookies[SESSION_COOKIE_NAME];
      if (!token) {
        return rejectUpgrade(socket, 401, 'Unauthorized');
      }

      let payload;
      try {
        payload = jwt.verify(token, config.jwtSecret);
      } catch {
        return rejectUpgrade(socket, 401, 'Invalid Session');
      }

      if (!payload || typeof payload.sub !== 'string') {
        return rejectUpgrade(socket, 401, 'Invalid Session');
      }

      const memberRes = await query(
        `SELECT u.id, u.username, rm.role
         FROM room_members rm
         INNER JOIN users u ON u.id = rm.user_id
         WHERE rm.room_id = $1 AND rm.user_id = $2`,
        [roomId, payload.sub]
      );

      if (memberRes.rows.length === 0) {
        return rejectUpgrade(socket, 403, 'Forbidden');
      }

      const verifiedUser = memberRes.rows[0];

      wss.handleUpgrade(req, socket, head, (ws) => {
        ws.user = {
          id: verifiedUser.id,
          username: verifiedUser.username,
          role: verifiedUser.role
        };
        ws.roomId = roomId;
        wss.emit('connection', ws, req);
      });
    } catch {
      rejectUpgrade(socket, 500, 'Internal Server Error');
    }
  });

  wss.on('connection', async (ws) => {
    const { roomId } = ws;

    try {
      const history = await getRecentMessages(roomId);
      if (ws.revoked || ws.readyState !== ws.OPEN) return;

      let conns = chatRooms.get(roomId);
      if (!conns) {
        conns = new Set();
        chatRooms.set(roomId, conns);
      }
      conns.add(ws);

      sendJson(ws, { type: 'history', messages: history });
    } catch {
      ws.close(1011, 'Failed to load chat history');
      return;
    }

    ws.on('message', async (raw) => {
      try {
        const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
        if (Buffer.byteLength(text, 'utf8') > MAX_CHAT_PAYLOAD_BYTES) {
          sendJson(ws, { type: 'error', error: 'Message payload too large.' });
          return;
        }

        const parsed = JSON.parse(text);
        if (parsed?.type !== 'message') {
          sendJson(ws, { type: 'error', error: 'Unsupported message type.' });
          return;
        }

        if (typeof parsed.content !== 'string' || !parsed.content.trim()) {
          sendJson(ws, { type: 'error', error: 'Message cannot be empty.' });
          return;
        }

        if (parsed.content.trim().length > MAX_CHAT_LENGTH) {
          sendJson(ws, {
            type: 'error',
            error: `Message exceeds ${MAX_CHAT_LENGTH} character limit.`
          });
          return;
        }

        if (isRateLimited(ws.user.id, rateMax, rateWindowMs)) {
          sendJson(ws, {
            type: 'error',
            error: 'Slow down: chat rate limit exceeded.'
          });
          return;
        }

        // Re-verify membership before saving/broadcasting
        const check = await query(
          `SELECT 1 FROM room_members WHERE room_id = $1 AND user_id = $2`,
          [roomId, ws.user.id]
        );
        if (check.rows.length === 0) {
          ws.close(4003, 'Removed from room');
          return;
        }

        // Always take sender's name from ws.user (session/DB), never from client
        const saved = await saveMessage({
          roomId,
          userId: ws.user.id,
          username: ws.user.username,
          content: parsed.content
        });

        const conns = chatRooms.get(roomId);
        if (conns) {
          for (const client of conns) {
            sendJson(client, { type: 'message', message: saved });
          }
        }
      } catch {
        sendJson(ws, { type: 'error', error: 'Invalid chat message.' });
      }
    });

    ws.on('close', () => {
      const conns = chatRooms.get(roomId);
      if (conns) {
        conns.delete(ws);
        if (conns.size === 0) {
          chatRooms.delete(roomId);
        }
      }
    });
  });

  return wss;
}
