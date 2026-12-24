import { WebSocketServer } from 'ws';
import jwt from 'jsonwebtoken';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { query } from '../config/db.js';
import { SESSION_COOKIE_NAME } from '../middleware/auth.js';
import {
  loadFileDoc,
  saveFileDoc,
  MAX_DOC_STATE_BYTES,
  MAX_DOC_TEXT_LENGTH
} from './documentService.js';
import { ensureRoomHasFirstFile, getRoomFileMeta } from './fileService.js';

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const MAX_WS_PAYLOAD_BYTES = 64 * 1024;
const SAVE_DEBOUNCE_MS = 1200;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// `${roomId}:${fileId}` -> { roomId, fileId, doc, awareness, conns: Set<ws>, saveTimer, loadingPromise, deleted }
const activeFiles = new Map();
const deletedFileIds = new Set();
let activeWss = null;

function docKey(roomId, fileId) {
  return `${roomId}:${fileId}`;
}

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

function sendMessage(ws, uint8Array) {
  if (ws.readyState === ws.OPEN) {
    ws.send(uint8Array, (err) => {
      if (err) {
        ws.terminate();
      }
    });
  }
}

function broadcast(entry, senderWs, uint8Array) {
  for (const conn of entry.conns) {
    if (conn !== senderWs && conn.readyState === conn.OPEN) {
      sendMessage(conn, uint8Array);
    }
  }
}

function scheduleSave(entry) {
  if (entry.deleted || deletedFileIds.has(entry.fileId)) return;
  if (entry.saveTimer) {
    clearTimeout(entry.saveTimer);
  }
  entry.saveTimer = setTimeout(async () => {
    entry.saveTimer = null;
    if (entry.deleted || deletedFileIds.has(entry.fileId)) return;
    try {
      await saveFileDoc(entry.fileId, entry.doc);
    } catch (err) {
      console.error(`Failed to save file ${entry.fileId}:`, err.message);
    }
  }, SAVE_DEBOUNCE_MS);
}

async function getOrLoadFile(roomId, fileId) {
  if (deletedFileIds.has(fileId)) {
    throw new Error('File was deleted');
  }
  const key = docKey(roomId, fileId);
  let entry = activeFiles.get(key);
  if (entry) {
    if (entry.loadingPromise) await entry.loadingPromise;
    if (entry.deleted) throw new Error('File was deleted');
    return entry;
  }

  entry = {
    roomId,
    fileId,
    doc: null,
    awareness: null,
    conns: new Set(),
    saveTimer: null,
    loadingPromise: null,
    deleted: false
  };
  activeFiles.set(key, entry);

  entry.loadingPromise = (async () => {
    const doc = await loadFileDoc(roomId, fileId);
    const awareness = new awarenessProtocol.Awareness(doc);
    awareness.setLocalState(null);

    doc.on('update', (update, origin) => {
      if (entry.deleted) return;
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      const message = encoding.toUint8Array(encoder);
      broadcast(entry, origin, message);
      scheduleSave(entry);
    });

    awareness.on('update', ({ added, updated, removed }, origin) => {
      if (entry.deleted) return;
      const changedClients = added.concat(updated, removed);
      if (origin && origin.controlledIds) {
        for (const id of added) origin.controlledIds.add(id);
        for (const id of removed) origin.controlledIds.delete(id);
      }
      if (origin && origin.user) {
        for (const clientId of added.concat(updated)) {
          const st = awareness.getStates().get(clientId);
          if (st && typeof st === 'object') {
            st.user = {
              ...(typeof st.user === 'object' && st.user !== null ? st.user : {}),
              id: origin.user.id,
              name: origin.user.username
            };
          }
        }
      }
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_AWARENESS);
      encoding.writeVarUint8Array(
        encoder,
        awarenessProtocol.encodeAwarenessUpdate(awareness, changedClients)
      );
      broadcast(entry, null, encoding.toUint8Array(encoder));
    });

    entry.doc = doc;
    entry.awareness = awareness;
    entry.loadingPromise = null;
  })();

  try {
    await entry.loadingPromise;
    return entry;
  } catch (err) {
    activeFiles.delete(key);
    throw err;
  }
}

async function flushAndCloseFileIfEmpty(entry) {
  if (entry.conns.size > 0) return;
  if (entry.saveTimer) {
    clearTimeout(entry.saveTimer);
    entry.saveTimer = null;
  }
  if (!entry.deleted && !deletedFileIds.has(entry.fileId) && entry.doc) {
    try {
      await saveFileDoc(entry.fileId, entry.doc);
    } catch (err) {
      console.error(`Final save failed for file ${entry.fileId}:`, err.message);
    }
  }
  if (entry.conns.size === 0) {
    entry.awareness?.destroy();
    entry.doc?.destroy();
    activeFiles.delete(docKey(entry.roomId, entry.fileId));
  }
}

export async function flushFileDoc(roomId, fileId) {
  const entry = activeFiles.get(docKey(roomId, fileId));
  if (!entry || entry.deleted || deletedFileIds.has(fileId)) return;
  if (entry.loadingPromise) await entry.loadingPromise;
  if (entry.saveTimer) {
    clearTimeout(entry.saveTimer);
    entry.saveTimer = null;
  }
  if (entry.doc && !entry.deleted) {
    await saveFileDoc(fileId, entry.doc);
  }
}

export function closeFileConnections(roomId, fileId, code = 4004, reason = 'File deleted') {
  deletedFileIds.add(fileId);
  const key = docKey(roomId, fileId);
  const entry = activeFiles.get(key);

  if (activeWss) {
    for (const ws of activeWss.clients) {
      if (ws.roomId === roomId && ws.fileId === fileId) {
        ws.revoked = true;
        ws.close(code, reason);
      }
    }
  }

  if (entry) {
    entry.deleted = true;
    if (entry.saveTimer) {
      clearTimeout(entry.saveTimer);
      entry.saveTimer = null;
    }
    for (const ws of entry.conns) {
      ws.revoked = true;
      ws.close(code, reason);
    }
    entry.conns.clear();
    entry.awareness?.destroy();
    entry.doc?.destroy();
    activeFiles.delete(key);
  }
}

function rejectUpgrade(socket, statusCode, message) {
  socket.write(
    `HTTP/1.1 ${statusCode} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`
  );
  socket.destroy();
}

export function disconnectUserFromRoom(roomId, userId, code = 4003, reason = 'Removed from room') {
  if (activeWss) {
    for (const ws of activeWss.clients) {
      if (ws.roomId === roomId && ws.user?.id === userId) {
        ws.revoked = true;
        ws.close(code, reason);
      }
    }
  }
  for (const entry of activeFiles.values()) {
    if (entry.roomId !== roomId) continue;
    for (const ws of entry.conns) {
      if (ws.user?.id === userId) {
        ws.revoked = true;
        ws.close(code, reason);
      }
    }
  }
}

export function disconnectUserAllRooms(userId, code = 4001, reason = 'Logged out') {
  if (activeWss) {
    for (const ws of activeWss.clients) {
      if (ws.user?.id === userId) {
        ws.revoked = true;
        ws.close(code, reason);
      }
    }
  }
  for (const entry of activeFiles.values()) {
    for (const ws of entry.conns) {
      if (ws.user?.id === userId) {
        ws.revoked = true;
        ws.close(code, reason);
      }
    }
  }
}

export async function flushAllRooms() {
  const tasks = [];
  for (const entry of activeFiles.values()) {
    if (entry.saveTimer) {
      clearTimeout(entry.saveTimer);
      entry.saveTimer = null;
    }
    if (entry.doc && !entry.deleted && !deletedFileIds.has(entry.fileId)) {
      tasks.push(saveFileDoc(entry.fileId, entry.doc));
    }
  }
  await Promise.all(tasks);
}

export function attachYjsWebSocket(httpServer, config) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_WS_PAYLOAD_BYTES
  });
  activeWss = wss;

  httpServer.on('upgrade', async (req, socket, head) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (!url.pathname.startsWith('/ws/rooms/')) {
        return;
      }

      const origin = req.headers.origin;
      if (!origin || origin !== config.clientOrigin) {
        return rejectUpgrade(socket, 403, 'Forbidden Origin');
      }

      const fileMatch = url.pathname.match(/^\/ws\/rooms\/([^/]+)\/files\/([^/]+)$/);
      const roomOnlyMatch = url.pathname.match(/^\/ws\/rooms\/([^/]+)$/);

      if (!fileMatch && !roomOnlyMatch) {
        return rejectUpgrade(socket, 404, 'Not Found');
      }

      const roomId = fileMatch ? fileMatch[1] : roomOnlyMatch[1];
      let fileId = fileMatch ? fileMatch[2] : null;

      if (!UUID_RE.test(roomId) || (fileId && !UUID_RE.test(fileId))) {
        return rejectUpgrade(socket, 400, 'Bad ID');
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

      // Verify user exists & is a member of this room in PostgreSQL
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

      if (fileId) {
        if (deletedFileIds.has(fileId)) {
          return rejectUpgrade(socket, 404, 'File Deleted');
        }
        const meta = await getRoomFileMeta(roomId, fileId);
        if (!meta || meta.is_folder) {
          return rejectUpgrade(socket, 404, 'File Not Found');
        }
      } else {
        const files = await ensureRoomHasFirstFile(roomId);
        fileId = files[0].id;
      }

      const verifiedUser = memberRes.rows[0];

      wss.handleUpgrade(req, socket, head, (ws) => {
        ws.user = {
          id: verifiedUser.id,
          username: verifiedUser.username,
          role: verifiedUser.role
        };
        ws.roomId = roomId;
        ws.fileId = fileId;
        ws.controlledIds = new Set();
        wss.emit('connection', ws, req);
      });
    } catch {
      rejectUpgrade(socket, 500, 'Internal Server Error');
    }
  });

  wss.on('connection', async (ws) => {
    const { roomId, fileId } = ws;
    let entry;

    try {
      entry = await getOrLoadFile(roomId, fileId);
    } catch {
      ws.close(4004, 'File unavailable');
      return;
    }

    if (ws.revoked || entry.deleted || ws.readyState !== ws.OPEN) {
      return;
    }

    entry.conns.add(ws);

    // Send initial sync step 1
    const syncEncoder = encoding.createEncoder();
    encoding.writeVarUint(syncEncoder, MSG_SYNC);
    syncProtocol.writeSyncStep1(syncEncoder, entry.doc);
    sendMessage(ws, encoding.toUint8Array(syncEncoder));

    // Send current awareness states
    const awarenessStates = entry.awareness.getStates();
    if (awarenessStates.size > 0) {
      const awEncoder = encoding.createEncoder();
      encoding.writeVarUint(awEncoder, MSG_AWARENESS);
      encoding.writeVarUint8Array(
        awEncoder,
        awarenessProtocol.encodeAwarenessUpdate(
          entry.awareness,
          Array.from(awarenessStates.keys())
        )
      );
      sendMessage(ws, encoding.toUint8Array(awEncoder));
    }

    ws.on('message', (rawData) => {
      try {
        if (entry.deleted || deletedFileIds.has(fileId)) {
          ws.close(4004, 'File deleted');
          return;
        }
        const data = new Uint8Array(rawData);
        if (data.byteLength > MAX_WS_PAYLOAD_BYTES) {
          ws.close(1009, 'Message too large');
          return;
        }

        const decoder = decoding.createDecoder(data);
        const msgType = decoding.readVarUint(decoder);

        if (msgType === MSG_SYNC) {
          if (ws.user?.role === 'viewer' || ws.roomCompleted) {
            ws.close(4003, 'Read-only access');
            return;
          }
          const encoder = encoding.createEncoder();
          encoding.writeVarUint(encoder, MSG_SYNC);
          syncProtocol.readSyncMessage(decoder, encoder, entry.doc, ws);

          // Enforce document size limits after applying update
          const textLen = entry.doc.getText('monaco').length;
          const stateSize = Y.encodeStateAsUpdate(entry.doc).byteLength;
          if (textLen > MAX_DOC_TEXT_LENGTH || stateSize > MAX_DOC_STATE_BYTES) {
            ws.close(1009, 'Document size limit exceeded');
            return;
          }

          if (encoding.length(encoder) > 1) {
            sendMessage(ws, encoding.toUint8Array(encoder));
          }
        } else if (msgType === MSG_AWARENESS) {
          const update = decoding.readVarUint8Array(decoder);
          awarenessProtocol.applyAwarenessUpdate(entry.awareness, update, ws);
        }
      } catch {
        ws.close(1003, 'Malformed message');
      }
    });

    ws.on('close', () => {
      entry.conns.delete(ws);
      if (ws.controlledIds.size > 0 && entry.awareness && !entry.deleted) {
        awarenessProtocol.removeAwarenessStates(
          entry.awareness,
          Array.from(ws.controlledIds),
          null
        );
      }
      flushAndCloseFileIfEmpty(entry);
    });
  });

  return wss;
}

export async function flushRoomFiles(roomId) {
  const tasks = [];
  for (const entry of activeFiles.values()) {
    if (entry.roomId === roomId && !entry.deleted && !deletedFileIds.has(entry.fileId)) {
      if (entry.saveTimer) {
        clearTimeout(entry.saveTimer);
        entry.saveTimer = null;
      }
      if (entry.doc) {
        tasks.push(saveFileDoc(entry.fileId, entry.doc).catch(() => {}));
      }
    }
  }
  await Promise.all(tasks);
}

export function setRoomReadOnly(roomId, isCompleted) {
  for (const entry of activeFiles.values()) {
    if (entry.roomId === roomId) {
      for (const ws of entry.conns) {
        ws.roomCompleted = isCompleted;
        if (ws.readyState === ws.OPEN) {
          ws.close(4005, isCompleted ? 'Room completed' : 'Room reopened');
        }
      }
    }
  }
}

export function disconnectAllFromRoom(roomId, code = 4006, reason = 'Room deleted') {
  for (const [key, entry] of activeFiles.entries()) {
    if (entry.roomId === roomId) {
      entry.deleted = true;
      deletedFileIds.add(entry.fileId);
      if (entry.saveTimer) {
        clearTimeout(entry.saveTimer);
        entry.saveTimer = null;
      }
      for (const ws of entry.conns) {
        try {
          ws.close(code, reason);
        } catch {
          // ignore
        }
      }
      entry.conns.clear();
      activeFiles.delete(key);
    }
  }
}
