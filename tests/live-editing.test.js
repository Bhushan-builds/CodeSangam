import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  WebSocket,
  Y,
  syncProtocol,
  encoding,
  decoding
} from '../server/config/yjsDeps.js';
import { createApp } from '../server/app.js';
import { initPool, query } from '../server/config/db.js';
import { loadConfig } from '../server/config/env.js';
import { attachYjsWebSocket, flushAllRooms } from '../server/services/yjsService.js';
import { resolveTestDatabaseUrl, assertTestDatabase } from './testDbGuard.js';

const MSG_SYNC = 0;

class TestHttpClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
    this.csrfToken = null;
  }

  _updateCookies(res) {
    const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const raw of setCookies) {
      const [pair] = raw.split(';');
      const eqIdx = pair.indexOf('=');
      if (eqIdx === -1) continue;
      const name = pair.slice(0, eqIdx).trim();
      const value = pair.slice(eqIdx + 1).trim();
      if (value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  cookieHeader() {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  async request(path, { method = 'GET', body } = {}) {
    const headers = { Cookie: this.cookieHeader() };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      if (!this.csrfToken) {
        const res = await fetch(`${this.baseUrl}/api/csrf-token`, {
          headers: { Cookie: this.cookieHeader() }
        });
        this._updateCookies(res);
        const data = await res.json();
        this.csrfToken = data.csrfToken;
        headers.Cookie = this.cookieHeader();
      }
      headers['X-CSRF-Token'] = this.csrfToken;
    }

    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    this._updateCookies(res);
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }
}

function connectWs({ wsUrl, cookie, origin }) {
  return new Promise((resolve, reject) => {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (origin) headers.Origin = origin;

    const ws = new WebSocket(wsUrl, { headers });
    ws.once('open', () => resolve(ws));
    ws.once('unexpected-response', (req, res) => {
      reject(new Error(`HTTP_${res.statusCode}`));
    });
    ws.once('error', (err) => reject(err));
  });
}

function syncYDocOverWs(ws, ydoc) {
  return new Promise((resolve) => {
    const onMessage = (raw) => {
      const decoder = decoding.createDecoder(new Uint8Array(raw));
      const msgType = decoding.readVarUint(decoder);
      if (msgType === MSG_SYNC) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MSG_SYNC);
        const syncType = syncProtocol.readSyncMessage(decoder, encoder, ydoc, 'remote');
        if (encoding.length(encoder) > 1) {
          ws.send(encoding.toUint8Array(encoder));
        }
        if (syncType === 0 || syncType === 2) {
          // Send our own sync step 1 too so we get full state
          const step1 = encoding.createEncoder();
          encoding.writeVarUint(step1, MSG_SYNC);
          syncProtocol.writeSyncStep1(step1, ydoc);
          ws.send(encoding.toUint8Array(step1));
          setTimeout(() => {
            ws.off('message', onMessage);
            resolve();
          }, 80);
        }
      }
    };
    ws.on('message', onMessage);
  });
}

describe('Stage 4: Live Editing WebSocket Security & Persistence', () => {
  let httpServer;
  let wss;
  let baseUrl;
  let wsBaseUrl;
  let pool;
  let config;
  const testEmails = ['ws_alice@example.com', 'ws_bob@example.com', 'ws_outsider@example.com'];

  async function cleanup() {
    await query(`DELETE FROM users WHERE email = ANY($1::text[])`, [testEmails]);
  }

  before(async () => {
    process.env.BCRYPT_ROUNDS = '4';
    config = loadConfig();
    config.nodeEnv = 'test';
    config.clientOrigin = 'http://localhost:5173';
    config.databaseUrl = resolveTestDatabaseUrl(config.databaseUrl);
    assertTestDatabase(config.databaseUrl);
    pool = initPool(config.databaseUrl);
    await cleanup();

    const app = createApp(config, { disableRateLimit: true });
    httpServer = http.createServer(app);
    wss = attachYjsWebSocket(httpServer, config);

    await new Promise((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => {
        const { port } = httpServer.address();
        baseUrl = `http://127.0.0.1:${port}`;
        wsBaseUrl = `ws://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await flushAllRooms();
    await new Promise((r) => setTimeout(r, 50));
    await cleanup();
    if (wss) {
      for (const client of wss.clients) {
        try {
          client.terminate();
        } catch {
          // ignore
        }
      }
      await new Promise((resolve) => wss.close(resolve));
    }
    if (httpServer) {
      httpServer.closeAllConnections?.();
      await new Promise((resolve) => httpServer.close(resolve));
    }
    if (pool) {
      await pool.end();
    }
  });

  it('rejects WebSocket upgrades for missing session, bad origin, and non-members', async () => {
    const alice = new TestHttpClient(baseUrl);
    await alice.request('/api/auth/signup', {
      method: 'POST',
      body: { username: 'ws_alice', email: 'ws_alice@example.com', password: 'Password123!' }
    });
    const roomRes = await alice.request('/api/rooms', {
      method: 'POST',
      body: { title: 'WS Room', language: 'python' }
    });
    const roomId = roomRes.data.room.id;

    // 1. Missing session cookie -> 401
    await assert.rejects(
      () => connectWs({ wsUrl: `${wsBaseUrl}/ws/rooms/${roomId}`, origin: 'http://localhost:5173' }),
      /HTTP_401/
    );

    // 2. Bad Origin -> 403
    await assert.rejects(
      () =>
        connectWs({
          wsUrl: `${wsBaseUrl}/ws/rooms/${roomId}`,
          cookie: alice.cookieHeader(),
          origin: 'http://evil.example'
        }),
      /HTTP_403/
    );

    // 3. Authenticated non-member -> 403
    const outsider = new TestHttpClient(baseUrl);
    await outsider.request('/api/auth/signup', {
      method: 'POST',
      body: {
        username: 'ws_outsider',
        email: 'ws_outsider@example.com',
        password: 'Password123!'
      }
    });
    await assert.rejects(
      () =>
        connectWs({
          wsUrl: `${wsBaseUrl}/ws/rooms/${roomId}`,
          cookie: outsider.cookieHeader(),
          origin: 'http://localhost:5173'
        }),
      /HTTP_403/
    );
  });

  it('immediately disconnects a removed member and a logged-out user', async () => {
    const alice = new TestHttpClient(baseUrl);
    await alice.request('/api/auth/login', {
      method: 'POST',
      body: { email: 'ws_alice@example.com', password: 'Password123!' }
    });
    const roomRes = await alice.request('/api/rooms', {
      method: 'POST',
      body: { title: 'Kick Test Room', language: 'python' }
    });
    const roomId = roomRes.data.room.id;
    const inviteToken = roomRes.data.inviteToken;

    const bob = new TestHttpClient(baseUrl);
    const bobSignup = await bob.request('/api/auth/signup', {
      method: 'POST',
      body: { username: 'ws_bob', email: 'ws_bob@example.com', password: 'Password123!' }
    });
    const bobId = bobSignup.data.user.id;

    await bob.request('/api/rooms/join', {
      method: 'POST',
      body: { inviteToken }
    });

    const bobWs = await connectWs({
      wsUrl: `${wsBaseUrl}/ws/rooms/${roomId}`,
      cookie: bob.cookieHeader(),
      origin: 'http://localhost:5173'
    });

    const bobClosed = new Promise((resolve) => {
      bobWs.once('close', (code) => resolve(code));
    });

    const delRes = await alice.request(`/api/rooms/${roomId}/members/${bobId}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    assert.ok(delRes.data.inviteToken && delRes.data.inviteToken !== inviteToken);
    const closeCode = await bobClosed;
    assert.equal(closeCode, 4003);

    // Removed Bob cannot reopen room or rejoin with old inviteToken
    const bobReopen = await bob.request(`/api/rooms/${roomId}`);
    assert.equal(bobReopen.status, 403);
    const bobRejoin = await bob.request('/api/rooms/join', {
      method: 'POST',
      body: { inviteToken }
    });
    assert.equal(bobRejoin.status, 404);

    // Also test logout disconnects Alice's active WebSocket
    const aliceWs = await connectWs({
      wsUrl: `${wsBaseUrl}/ws/rooms/${roomId}`,
      cookie: alice.cookieHeader(),
      origin: 'http://localhost:5173'
    });
    const aliceClosed = new Promise((resolve) => {
      aliceWs.once('close', (code) => resolve(code));
    });

    await alice.request('/api/auth/logout', { method: 'POST' });
    const aliceCloseCode = await aliceClosed;
    assert.equal(aliceCloseCode, 4001);
  });

  it('saves document to PostgreSQL on last leave and reloads without duplicating text', async () => {
    const alice = new TestHttpClient(baseUrl);
    await alice.request('/api/auth/login', {
      method: 'POST',
      body: { email: 'ws_alice@example.com', password: 'Password123!' }
    });
    const roomRes = await alice.request('/api/rooms', {
      method: 'POST',
      body: { title: 'Persistence Room', language: 'python' }
    });
    const roomId = roomRes.data.room.id;

    // First connection: sync starter text and append one unique line
    const ws1 = await connectWs({
      wsUrl: `${wsBaseUrl}/ws/rooms/${roomId}`,
      cookie: alice.cookieHeader(),
      origin: 'http://localhost:5173'
    });
    const doc1 = new Y.Doc();
    await syncYDocOverWs(ws1, doc1);

    const ytext1 = doc1.getText('monaco');
    const initialText = ytext1.toString();
    assert.match(initialText, /Welcome to CodeSangam/);

    doc1.on('update', (update) => {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeUpdate(enc, update);
      ws1.send(encoding.toUint8Array(enc));
    });

    const marker = '\nprint("persisted_once_marker")';
    ytext1.insert(ytext1.length, marker);

    // Wait briefly for update to reach server, then close (last user leaves -> saves to DB)
    await new Promise((r) => setTimeout(r, 150));
    const closed = new Promise((r) => ws1.once('close', r));
    ws1.close();
    await closed;
    await new Promise((r) => setTimeout(r, 150));

    // Verify PostgreSQL row exists with exact text
    const dbRes = await query(
      `SELECT plain_text FROM room_files WHERE room_id = $1 AND is_folder = false`,
      [roomId]
    );
    assert.equal(dbRes.rows.length, 1);
    assert.equal(dbRes.rows[0].plain_text, initialText + marker);

    // Second connection with fresh Y.Doc: must reload exact text without duplication
    const ws2 = await connectWs({
      wsUrl: `${wsBaseUrl}/ws/rooms/${roomId}`,
      cookie: alice.cookieHeader(),
      origin: 'http://localhost:5173'
    });
    const doc2 = new Y.Doc();
    await syncYDocOverWs(ws2, doc2);

    const reloadedText = doc2.getText('monaco').toString();
    assert.equal(reloadedText, initialText + marker);
    assert.equal(reloadedText.split('persisted_once_marker').length - 1, 1);

    const closed2 = new Promise((r) => ws2.once('close', r));
    ws2.close();
    await closed2;
  });
});
