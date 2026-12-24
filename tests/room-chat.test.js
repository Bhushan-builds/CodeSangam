import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from '../server/config/yjsDeps.js';
import { createApp } from '../server/app.js';
import { initPool, query } from '../server/config/db.js';
import { loadConfig } from '../server/config/env.js';
import { attachChatWebSocket } from '../server/services/chatWsService.js';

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

function connectChatWs({ wsUrl, cookie, origin }) {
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

function nextJsonMessage(ws) {
  return new Promise((resolve) => {
    ws.once('message', (raw) => {
      resolve(JSON.parse(raw.toString('utf8')));
    });
  });
}

describe('Room Chat: Authenticated WebSocket & PostgreSQL Persistence', () => {
  let httpServer;
  let baseUrl;
  let wsBaseUrl;
  let pool;
  let alice;
  let bob;
  let bobId;
  let outsider;
  let roomId;
  let inviteToken;
  const testEmails = ['chat_alice@example.com', 'chat_bob@example.com', 'chat_outsider@example.com'];

  async function cleanup() {
    await query(`DELETE FROM users WHERE email = ANY($1::text[])`, [testEmails]);
  }

  before(async () => {
    process.env.BCRYPT_ROUNDS = '4';
    const config = loadConfig();
    config.nodeEnv = 'test';
    config.clientOrigin = 'http://localhost:5173';
    pool = initPool(config.databaseUrl);
    await cleanup();

    const app = createApp(config, { disableRateLimit: true });
    httpServer = http.createServer(app);
    attachChatWebSocket(httpServer, config, { chatRateMax: 3, chatRateWindowMs: 10_000 });

    await new Promise((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => {
        const { port } = httpServer.address();
        baseUrl = `http://127.0.0.1:${port}`;
        wsBaseUrl = `ws://127.0.0.1:${port}`;
        resolve();
      });
    });

    alice = new TestHttpClient(baseUrl);
    await alice.request('/api/auth/signup', {
      method: 'POST',
      body: { username: 'chat_alice', email: 'chat_alice@example.com', password: 'Password123!' }
    });
    const roomRes = await alice.request('/api/rooms', {
      method: 'POST',
      body: { title: 'Chat Room', language: 'python' }
    });
    roomId = roomRes.data.room.id;
    inviteToken = roomRes.data.inviteToken;

    bob = new TestHttpClient(baseUrl);
    const bobSignup = await bob.request('/api/auth/signup', {
      method: 'POST',
      body: { username: 'chat_bob', email: 'chat_bob@example.com', password: 'Password123!' }
    });
    bobId = bobSignup.data.user.id;
    await bob.request('/api/rooms/join', {
      method: 'POST',
      body: { inviteToken }
    });

    outsider = new TestHttpClient(baseUrl);
    await outsider.request('/api/auth/signup', {
      method: 'POST',
      body: { username: 'chat_outsider', email: 'chat_outsider@example.com', password: 'Password123!' }
    });
  });

  after(async () => {
    await cleanup();
    if (httpServer) {
      httpServer.closeAllConnections?.();
      await new Promise((r) => httpServer.close(r));
    }
    if (pool) await pool.end();
  });

  it('rejects chat WebSocket for unauthenticated users, bad origin, and non-members', async () => {
    await assert.rejects(
      () => connectChatWs({ wsUrl: `${wsBaseUrl}/ws/chat/${roomId}`, origin: 'http://localhost:5173' }),
      /HTTP_401/
    );

    await assert.rejects(
      () =>
        connectChatWs({
          wsUrl: `${wsBaseUrl}/ws/chat/${roomId}`,
          cookie: alice.cookieHeader(),
          origin: 'http://evil.example'
        }),
      /HTTP_403/
    );

    await assert.rejects(
      () =>
        connectChatWs({
          wsUrl: `${wsBaseUrl}/ws/chat/${roomId}`,
          cookie: outsider.cookieHeader(),
          origin: 'http://localhost:5173'
        }),
      /HTTP_403/
    );
  });

  it('uses session username (ignoring spoofed sender), persists to PostgreSQL, and enforces length & rate limits', async () => {
    const wsAlice = await connectChatWs({
      wsUrl: `${wsBaseUrl}/ws/chat/${roomId}`,
      cookie: alice.cookieHeader(),
      origin: 'http://localhost:5173'
    });
    const hist1 = await nextJsonMessage(wsAlice);
    assert.equal(hist1.type, 'history');

    const incomingPromise = nextJsonMessage(wsAlice);
    wsAlice.send(
      JSON.stringify({
        type: 'message',
        username: 'spoofed_admin',
        userId: '00000000-0000-0000-0000-000000000000',
        content: 'Hello <script>alert(1)</script>'
      })
    );
    const msg = await incomingPromise;
    assert.equal(msg.type, 'message');
    assert.equal(msg.message.username, 'chat_alice');
    assert.equal(msg.message.content, 'Hello <script>alert(1)</script>');

    // Oversized message (> 500 chars) rejected
    const errTooLongP = nextJsonMessage(wsAlice);
    wsAlice.send(JSON.stringify({ type: 'message', content: 'A'.repeat(501) }));
    const errTooLong = await errTooLongP;
    assert.equal(errTooLong.type, 'error');
    assert.match(errTooLong.error, /500 character limit/);

    // Rate limit (chatRateMax = 3; 1 already sent, send 2 more then 4th triggers rate limit)
    const p2 = nextJsonMessage(wsAlice);
    wsAlice.send(JSON.stringify({ type: 'message', content: 'msg 2' }));
    await p2;
    const p3 = nextJsonMessage(wsAlice);
    wsAlice.send(JSON.stringify({ type: 'message', content: 'msg 3' }));
    await p3;

    const rateErrP = nextJsonMessage(wsAlice);
    wsAlice.send(JSON.stringify({ type: 'message', content: 'msg 4' }));
    const rateErr = await rateErrP;
    assert.equal(rateErr.type, 'error');
    assert.match(rateErr.error, /rate limit/i);

    wsAlice.close();

    // New connection loads persisted messages from PostgreSQL
    const wsAliceReload = await connectChatWs({
      wsUrl: `${wsBaseUrl}/ws/chat/${roomId}`,
      cookie: alice.cookieHeader(),
      origin: 'http://localhost:5173'
    });
    const hist2 = await nextJsonMessage(wsAliceReload);
    assert.equal(hist2.type, 'history');
    assert.equal(hist2.messages.length, 3);
    assert.equal(hist2.messages[0].username, 'chat_alice');
    wsAliceReload.close();
  });

  it('disconnects removed members and logged-out users from chat WebSocket', async () => {
    const wsBob = await connectChatWs({
      wsUrl: `${wsBaseUrl}/ws/chat/${roomId}`,
      cookie: bob.cookieHeader(),
      origin: 'http://localhost:5173'
    });
    await nextJsonMessage(wsBob);

    const bobClosed = new Promise((resolve) => wsBob.once('close', (code) => resolve(code)));
    await alice.request(`/api/rooms/${roomId}/members/${bobId}`, { method: 'DELETE' });
    assert.equal(await bobClosed, 4003);

    const wsAlice = await connectChatWs({
      wsUrl: `${wsBaseUrl}/ws/chat/${roomId}`,
      cookie: alice.cookieHeader(),
      origin: 'http://localhost:5173'
    });
    await nextJsonMessage(wsAlice);

    const aliceClosed = new Promise((resolve) => wsAlice.once('close', (code) => resolve(code)));
    await alice.request('/api/auth/logout', { method: 'POST' });
    assert.equal(await aliceClosed, 4001);
  });
});
