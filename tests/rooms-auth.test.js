import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createApp } from '../server/app.js';
import { initPool, query, setPool } from '../server/config/db.js';
import { loadConfig } from '../server/config/env.js';

/**
 * Lightweight in-memory PostgreSQL pool adapter for running Stage 3
 * HTTP/middleware/service integration tests without a live Postgres instance.
 */
function createInMemoryPool() {
  const users = [];
  const rooms = [];
  const roomMembers = [];

  async function runQuery(sql, params = []) {
    const normalized = sql.replace(/\s+/g, ' ').trim();

    if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
      return { rows: [] };
    }

    if (normalized.startsWith('SELECT id FROM users WHERE email = $1 OR username = $2')) {
      const [email, username] = params;
      const found = users.filter((u) => u.email === email || u.username === username);
      return { rows: found.map((u) => ({ id: u.id })) };
    }

    if (normalized.startsWith('INSERT INTO users')) {
      const [username, email, password_hash] = params;
      const row = {
        id: crypto.randomUUID(),
        username,
        email,
        password_hash,
        created_at: new Date().toISOString()
      };
      users.push(row);
      return {
        rows: [{ id: row.id, username: row.username, email: row.email, created_at: row.created_at }]
      };
    }

    if (normalized.startsWith('SELECT id, username, email, password_hash, created_at FROM users WHERE email = $1')) {
      const [email] = params;
      return { rows: users.filter((u) => u.email === email) };
    }

    if (normalized.startsWith('SELECT id, username, email, created_at FROM users WHERE id = $1')) {
      const [id] = params;
      const found = users.find((u) => u.id === id);
      return {
        rows: found
          ? [{ id: found.id, username: found.username, email: found.email, created_at: found.created_at }]
          : []
      };
    }

    if (normalized.startsWith('INSERT INTO rooms')) {
      const [id, title, language, owner_id, invite_token_hash] = params;
      const now = new Date().toISOString();
      const row = {
        id,
        title,
        language,
        owner_id,
        invite_token_hash,
        created_at: now,
        updated_at: now
      };
      rooms.push(row);
      return {
        rows: [{ id, title, language, owner_id, created_at: now, updated_at: now }]
      };
    }

    if (normalized.startsWith('INSERT INTO room_members')) {
      const [room_id, user_id, roleParam] = params;
      const role = roleParam || (normalized.includes("'owner'") ? 'owner' : 'editor');
      const exists = roomMembers.some((m) => m.room_id === room_id && m.user_id === user_id);
      if (!exists) {
        roomMembers.push({
          room_id,
          user_id,
          role,
          joined_at: new Date().toISOString()
        });
      }
      return { rows: [] };
    }

    if (normalized.startsWith('SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2')) {
      const [room_id, user_id] = params;
      const found = roomMembers.find((m) => m.room_id === room_id && m.user_id === user_id);
      return { rows: found ? [{ role: found.role }] : [] };
    }

    if (normalized.startsWith('SELECT r.id, r.title, r.language, r.owner_id')) {
      const [user_id] = params;
      const rows = roomMembers
        .filter((m) => m.user_id === user_id)
        .map((m) => {
          const r = rooms.find((rm) => rm.id === m.room_id);
          return r
            ? {
                id: r.id,
                title: r.title,
                language: r.language,
                owner_id: r.owner_id,
                created_at: r.created_at,
                updated_at: r.updated_at,
                role: m.role
              }
            : null;
        })
        .filter(Boolean);
      return { rows };
    }

    if (normalized.startsWith('SELECT owner_id FROM rooms WHERE id = $1')) {
      const [id] = params;
      const r = rooms.find((rm) => rm.id === id);
      return { rows: r ? [{ owner_id: r.owner_id }] : [] };
    }

    if (normalized.startsWith('SELECT id, title, language, owner_id, created_at, updated_at FROM rooms WHERE id = $1')) {
      const [id] = params;
      const r = rooms.find((rm) => rm.id === id);
      return {
        rows: r
          ? [{
              id: r.id,
              title: r.title,
              language: r.language,
              owner_id: r.owner_id,
              created_at: r.created_at,
              updated_at: r.updated_at
            }]
          : []
      };
    }

    if (normalized.startsWith('SELECT u.id, u.username, rm.role, rm.joined_at FROM room_members')) {
      const [room_id] = params;
      const rows = roomMembers
        .filter((m) => m.room_id === room_id)
        .map((m) => {
          const u = users.find((usr) => usr.id === m.user_id);
          return {
            id: u.id,
            username: u.username,
            role: m.role,
            joined_at: m.joined_at
          };
        });
      return { rows };
    }

    if (normalized.startsWith('SELECT id, title, language, owner_id, created_at, updated_at FROM rooms WHERE invite_token_hash = $1')) {
      const [hash] = params;
      const r = rooms.find((rm) => rm.invite_token_hash === hash);
      return {
        rows: r
          ? [{
              id: r.id,
              title: r.title,
              language: r.language,
              owner_id: r.owner_id,
              created_at: r.created_at,
              updated_at: r.updated_at
            }]
          : []
      };
    }

    if (normalized.startsWith('DELETE FROM room_members WHERE room_id = $1 AND user_id = $2')) {
      const [room_id, user_id] = params;
      const idx = roomMembers.findIndex((m) => m.room_id === room_id && m.user_id === user_id);
      if (idx === -1) return { rows: [] };
      roomMembers.splice(idx, 1);
      return { rows: [{ user_id }] };
    }

    if (normalized.startsWith('UPDATE rooms SET invite_token_hash = $1')) {
      const [hash, id] = params;
      const r = rooms.find((rm) => rm.id === id);
      if (!r) return { rows: [] };
      r.invite_token_hash = hash;
      r.updated_at = new Date().toISOString();
      return { rows: [{ id: r.id }] };
    }

    throw new Error(`Unhandled SQL in test adapter: ${normalized}`);
  }

  return {
    query: runQuery,
    async connect() {
      return {
        query: runQuery,
        release() {}
      };
    },
    async end() {}
  };
}

class CookieClient {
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
      if (value === '') {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  _cookieHeader() {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  async fetchCsrf() {
    const res = await fetch(`${this.baseUrl}/api/csrf-token`, {
      headers: { Cookie: this._cookieHeader() }
    });
    this._updateCookies(res);
    const data = await res.json();
    this.csrfToken = data.csrfToken;
    return this.csrfToken;
  }

  async request(path, { method = 'GET', body, skipCsrf = false } = {}) {
    const headers = { Cookie: this._cookieHeader() };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !skipCsrf) {
      if (!this.csrfToken) await this.fetchCsrf();
      headers['X-CSRF-Token'] = this.csrfToken;
      headers.Cookie = this._cookieHeader();
    }

    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    this._updateCookies(res);
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data, headers: res.headers };
  }
}

describe('Stage 3: Auth & Private Room Permissions', () => {
  let server;
  let baseUrl;
  let pool;
  const useMockDb = process.env.USE_MOCK_DB === 'true';
  const testEmails = ['alice@example.com', 'bob@example.com', 'charlie@example.com'];

  async function cleanupTestUsers() {
    if (useMockDb) return;
    await query(
      `DELETE FROM users WHERE email = ANY($1::text[])`,
      [testEmails]
    );
  }

  before(async () => {
    process.env.BCRYPT_ROUNDS = '4';
    let appConfig;

    if (useMockDb) {
      setPool(createInMemoryPool());
      appConfig = {
        nodeEnv: 'test',
        isProd: false,
        port: 0,
        clientOrigin: 'http://localhost:5173',
        databaseUrl: 'postgres://unused-in-mock',
        jwtSecret: 'test-jwt-secret-key-at-least-32-chars-long',
        csrfSecret: 'test-csrf-secret-key-at-least-32-chars-long',
        cookieSecure: false,
        rateLimitWindowMs: 60000,
        rateLimitMaxRequests: 1000
      };
    } else {
      appConfig = loadConfig();
      appConfig.nodeEnv = 'test';
      pool = initPool(appConfig.databaseUrl);
      await cleanupTestUsers();
    }

    const app = createApp(appConfig, { disableRateLimit: true });

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await cleanupTestUsers();
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (pool) {
      await pool.end();
    }
  });

  it('rejects logged-out users from listing, creating, or opening rooms (401)', async () => {
    const anon = new CookieClient(baseUrl);
    const fakeRoomId = crypto.randomUUID();

    const listRes = await anon.request('/api/rooms');
    assert.equal(listRes.status, 401);

    const openRes = await anon.request(`/api/rooms/${fakeRoomId}`);
    assert.equal(openRes.status, 401);

    const createRes = await anon.request('/api/rooms', {
      method: 'POST',
      body: { title: 'Secret Room', language: 'python' }
    });
    assert.equal(createRes.status, 401);
  });

  it('rejects mutating requests without a valid CSRF token (403)', async () => {
    const client = new CookieClient(baseUrl);
    const res = await client.request('/api/auth/login', {
      method: 'POST',
      skipCsrf: true,
      body: { email: 'nobody@example.com', password: 'password123' }
    });
    assert.equal(res.status, 403);
  });

  it('returns identical generic error for unregistered email and wrong password', async () => {
    const owner = new CookieClient(baseUrl);
    const signupRes = await owner.request('/api/auth/signup', {
      method: 'POST',
      body: {
        username: 'alice_dev',
        email: 'alice@example.com',
        password: 'StrongPassword!1'
      }
    });
    assert.equal(signupRes.status, 201);

    const setCookieHeader = signupRes.headers.getSetCookie().join(';');
    assert.match(setCookieHeader, /HttpOnly/i);
    assert.match(setCookieHeader, /SameSite=Lax/i);

    const guest = new CookieClient(baseUrl);
    const unknownEmailLogin = await guest.request('/api/auth/login', {
      method: 'POST',
      body: { email: 'notfound@example.com', password: 'StrongPassword!1' }
    });
    const wrongPassLogin = await guest.request('/api/auth/login', {
      method: 'POST',
      body: { email: 'alice@example.com', password: 'WrongPassword!9' }
    });

    assert.equal(unknownEmailLogin.status, 401);
    assert.equal(wrongPassLogin.status, 401);
    assert.equal(unknownEmailLogin.data.error, wrongPassLogin.data.error);
  });

  it('blocks non-members from opening a room, allows invite join, and revokes access on removal', async () => {
    const alice = new CookieClient(baseUrl);
    await alice.request('/api/auth/login', {
      method: 'POST',
      body: { email: 'alice@example.com', password: 'StrongPassword!1' }
    });

    const createRes = await alice.request('/api/rooms', {
      method: 'POST',
      body: { title: 'Algorithm Pair', language: 'cpp' }
    });
    assert.equal(createRes.status, 201);
    const roomId = createRes.data.room.id;
    const firstInvite = createRes.data.inviteToken;
    assert.ok(firstInvite.length >= 24);

    // Bob signs up (not a member yet)
    const bob = new CookieClient(baseUrl);
    const bobSignup = await bob.request('/api/auth/signup', {
      method: 'POST',
      body: {
        username: 'bob_dev',
        email: 'bob@example.com',
        password: 'AnotherStrongPass!2'
      }
    });
    assert.equal(bobSignup.status, 201);
    const bobId = bobSignup.data.user.id;

    // Non-member Bob cannot open Alice's room
    const forbiddenOpen = await bob.request(`/api/rooms/${roomId}`);
    assert.equal(forbiddenOpen.status, 403);

    // Non-member Bob cannot reset Alice's invite link
    const forbiddenReset = await bob.request(`/api/rooms/${roomId}/invite/reset`, {
      method: 'POST'
    });
    assert.equal(forbiddenReset.status, 403);

    // Bob joins using invite token
    const joinRes = await bob.request('/api/rooms/join', {
      method: 'POST',
      body: { inviteToken: firstInvite }
    });
    assert.equal(joinRes.status, 200);

    // Now Bob can open the room
    const memberOpen = await bob.request(`/api/rooms/${roomId}`);
    assert.equal(memberOpen.status, 200);
    assert.equal(memberOpen.data.room.members.length, 2);

    // Non-owner Bob cannot remove Alice
    const aliceId = memberOpen.data.room.owner_id;
    const bobRemoveForbidden = await bob.request(`/api/rooms/${roomId}/members/${aliceId}`, {
      method: 'DELETE'
    });
    assert.equal(bobRemoveForbidden.status, 403);

    // Alice resets invite link; old token stops working
    const resetRes = await alice.request(`/api/rooms/${roomId}/invite/reset`, {
      method: 'POST'
    });
    assert.equal(resetRes.status, 200);
    const secondInvite = resetRes.data.inviteToken;
    assert.notEqual(secondInvite, firstInvite);

    const charlie = new CookieClient(baseUrl);
    await charlie.request('/api/auth/signup', {
      method: 'POST',
      body: {
        username: 'charlie_dev',
        email: 'charlie@example.com',
        password: 'ThirdStrongPass!3'
      }
    });
    const staleJoin = await charlie.request('/api/rooms/join', {
      method: 'POST',
      body: { inviteToken: firstInvite }
    });
    assert.equal(staleJoin.status, 404);

    // Alice removes Bob; Bob can no longer open the room AND invite link auto-rotates
    const removeRes = await alice.request(`/api/rooms/${roomId}/members/${bobId}`, {
      method: 'DELETE'
    });
    assert.equal(removeRes.status, 200);
    assert.ok(removeRes.data.inviteToken && removeRes.data.inviteToken !== secondInvite);

    const postRemovalOpen = await bob.request(`/api/rooms/${roomId}`);
    assert.equal(postRemovalOpen.status, 403);

    // Bob cannot rejoin using the old invite link
    const rejoinOldInvite = await bob.request('/api/rooms/join', {
      method: 'POST',
      body: { inviteToken: secondInvite }
    });
    assert.equal(rejoinOldInvite.status, 404);
  });
});
