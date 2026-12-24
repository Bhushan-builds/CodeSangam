import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../server/app.js';
import { initPool, query } from '../server/config/db.js';
import { loadConfig } from '../server/config/env.js';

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

describe('Stage 5: Sandboxed Python & C++ Execution (Real Piston)', () => {
  let httpServer;
  let baseUrl;
  let pool;
  let alice;
  let outsider;
  let roomId;
  const testEmails = ['exec_alice@example.com', 'exec_outsider@example.com'];

  async function cleanup() {
    await query(`DELETE FROM users WHERE email = ANY($1::text[])`, [testEmails]);
  }

  before(async () => {
    process.env.BCRYPT_ROUNDS = '4';
    const config = loadConfig();
    config.nodeEnv = 'test';
    pool = initPool(config.databaseUrl);
    await cleanup();

    const app = createApp(config, { disableRateLimit: true });
    httpServer = http.createServer(app);

    await new Promise((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
        resolve();
      });
    });

    alice = new TestHttpClient(baseUrl);
    await alice.request('/api/auth/signup', {
      method: 'POST',
      body: { username: 'exec_alice', email: 'exec_alice@example.com', password: 'Password123!' }
    });
    const roomRes = await alice.request('/api/rooms', {
      method: 'POST',
      body: { title: 'Sandbox Room', language: 'python' }
    });
    roomId = roomRes.data.room.id;

    outsider = new TestHttpClient(baseUrl);
    await outsider.request('/api/auth/signup', {
      method: 'POST',
      body: {
        username: 'exec_outsider',
        email: 'exec_outsider@example.com',
        password: 'Password123!'
      }
    });
  });

  after(async () => {
    await cleanup();
    if (httpServer) await new Promise((r) => httpServer.close(r));
    if (pool) await pool.end();
  });

  it('blocks logged-out users and non-members from executing code', async () => {
    const anon = new TestHttpClient(baseUrl);
    const r1 = await anon.request(`/api/rooms/${roomId}/execute`, {
      method: 'POST',
      body: { language: 'python', code: 'print(1)' }
    });
    assert.equal(r1.status, 401);

    const r2 = await outsider.request(`/api/rooms/${roomId}/execute`, {
      method: 'POST',
      body: { language: 'python', code: 'print(1)' }
    });
    assert.equal(r2.status, 403);
  });

  it('runs a normal Python program with stdin', async () => {
    const res = await alice.request(`/api/rooms/${roomId}/execute`, {
      method: 'POST',
      body: {
        language: 'python',
        code: 'name = input().strip()\nprint(f"Hello, {name}!")',
        stdin: 'CodeSangam\n'
      }
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.result.run.code, 0);
    assert.equal(res.data.result.run.stdout.trim(), 'Hello, CodeSangam!');
  });

  it('compiles and runs a normal C++ program with stdin, and reports compile errors', async () => {
    const okRes = await alice.request(`/api/rooms/${roomId}/execute`, {
      method: 'POST',
      body: {
        language: 'cpp',
        code: '#include <iostream>\nint main(){ int x; std::cin >> x; std::cout << x * 2 << "\\n"; return 0; }',
        stdin: '21\n'
      }
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.data.result.compile.code, 0);
    assert.equal(okRes.data.result.run.stdout.trim(), '42');

    const errRes = await alice.request(`/api/rooms/${roomId}/execute`, {
      method: 'POST',
      body: {
        language: 'cpp',
        code: 'int main() { broken_syntax }'
      }
    });
    assert.equal(errRes.status, 200);
    assert.notEqual(errRes.data.result.compile.code, 0);
    assert.ok(errRes.data.result.compile.stderr.length > 0);
  });

  it('terminates an infinite loop via timeout', async () => {
    const res = await alice.request(`/api/rooms/${roomId}/execute`, {
      method: 'POST',
      body: {
        language: 'python',
        code: 'while True:\n    pass'
      }
    });
    assert.equal(res.status, 200);
    assert.ok(
      res.data.result.run.signal === 'SIGKILL' || res.data.result.run.code !== 0,
      `Expected timeout termination, got: ${JSON.stringify(res.data.result.run)}`
    );
  });

  it('blocks excessive memory allocation', async () => {
    const res = await alice.request(`/api/rooms/${roomId}/execute`, {
      method: 'POST',
      body: {
        language: 'python',
        code: 'buf = bytearray(512 * 1024 * 1024)\nprint(len(buf))'
      }
    });
    assert.equal(res.status, 200);
    assert.ok(
      res.data.result.run.code !== 0 || res.data.result.run.signal !== null,
      `Expected memory error, got: ${JSON.stringify(res.data.result.run)}`
    );
  });

  it('caps huge output cleanly', async () => {
    const res = await alice.request(`/api/rooms/${roomId}/execute`, {
      method: 'POST',
      body: {
        language: 'python',
        code: 'print("A" * 100000)'
      }
    });
    assert.equal(res.status, 200);
    assert.ok(res.data.result.run.stdout.length <= 16500);
  });

  it('blocks network access inside the sandbox', async () => {
    const res = await alice.request(`/api/rooms/${roomId}/execute`, {
      method: 'POST',
      body: {
        language: 'python',
        code: 'import urllib.request\ntry:\n    urllib.request.urlopen("http://1.1.1.1", timeout=2)\n    print("NETWORK_ALLOWED")\nexcept Exception as e:\n    print("BLOCKED:", type(e).__name__, e)'
      }
    });
    assert.equal(res.status, 200);
    assert.doesNotMatch(res.data.result.run.stdout, /NETWORK_ALLOWED/);
    assert.match(res.data.result.run.stdout, /BLOCKED:/);
  });

  it('blocks reading app server files and host secrets', async () => {
    const res = await alice.request(`/api/rooms/${roomId}/execute`, {
      method: 'POST',
      body: {
        language: 'python',
        code: 'for p in ["/etc/shadow", "../../.env", "/app/.env"]:\n    try:\n        print(p, open(p).read(40))\n    except Exception as e:\n        print(p, "DENIED:", type(e).__name__)'
      }
    });
    assert.equal(res.status, 200);
    assert.doesNotMatch(res.data.result.run.stdout, /JWT_SECRET/);
    assert.match(res.data.result.run.stdout, /DENIED:/);
  });
});
