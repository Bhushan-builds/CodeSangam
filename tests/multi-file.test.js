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
import { attachChatWebSocket } from '../server/services/chatWsService.js';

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
    ws.once('unexpected-response', (req, res) => reject(new Error(`HTTP_${res.statusCode}`)));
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

describe('Multi-File Support: Security, Sync & Persistence', () => {
  let httpServer;
  let baseUrl;
  let wsBaseUrl;
  let pool;
  let alice;
  let viewerUser;
  let outsider;
  let roomId;
  const testEmails = ['mf_alice@example.com', 'mf_viewer@example.com', 'mf_outsider@example.com'];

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
    attachYjsWebSocket(httpServer, config);
    attachChatWebSocket(httpServer, config);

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
      body: { username: 'mf_alice', email: 'mf_alice@example.com', password: 'Password123!' }
    });
    const roomRes = await alice.request('/api/rooms', {
      method: 'POST',
      body: { title: 'Multi-File Room', language: 'python' }
    });
    roomId = roomRes.data.room.id;

    viewerUser = new TestHttpClient(baseUrl);
    const vSignup = await viewerUser.request('/api/auth/signup', {
      method: 'POST',
      body: { username: 'mf_viewer', email: 'mf_viewer@example.com', password: 'Password123!' }
    });
    await alice.request('/api/rooms/join', { method: 'GET' }); // noop
    await query(
      `INSERT INTO room_members (room_id, user_id, role) VALUES ($1, $2, 'viewer')`,
      [roomId, vSignup.data.user.id]
    );

    outsider = new TestHttpClient(baseUrl);
    await outsider.request('/api/auth/signup', {
      method: 'POST',
      body: { username: 'mf_outsider', email: 'mf_outsider@example.com', password: 'Password123!' }
    });
  });

  after(async () => {
    await flushAllRooms();
    await new Promise((r) => setTimeout(r, 50));
    await cleanup();
    if (httpServer) {
      httpServer.closeAllConnections?.();
      await new Promise((r) => httpServer.close(r));
    }
    if (pool) await pool.end();
  });

  it('migrates legacy room_documents into first file without losing code', async () => {
    const legacyDoc = new Y.Doc();
    legacyDoc.getText('monaco').insert(0, 'print("legacy_preserved")');
    await query(
      `INSERT INTO room_documents (room_id, yjs_state, plain_text) VALUES ($1, $2, $3)`,
      [roomId, Buffer.from(Y.encodeStateAsUpdate(legacyDoc)), 'print("legacy_preserved")']
    );
    legacyDoc.destroy();

    const listRes = await alice.request(`/api/rooms/${roomId}/files`);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.data.files.length, 1);
    assert.equal(listRes.data.files[0].name, 'main.py');

    const dbRow = await query(
      `SELECT plain_text FROM room_files WHERE id = $1`,
      [listRes.data.files[0].id]
    );
    assert.equal(dbRow.rows[0].plain_text, 'print("legacy_preserved")');
  });

  it('enforces auth, room membership, and viewer read-only restrictions on files and WS', async () => {
    const anon = new TestHttpClient(baseUrl);
    assert.equal((await anon.request(`/api/rooms/${roomId}/files`)).status, 401);
    assert.equal((await outsider.request(`/api/rooms/${roomId}/files`)).status, 403);

    // Viewer can list files, but cannot create, rename, or delete
    const viewerList = await viewerUser.request(`/api/rooms/${roomId}/files`);
    assert.equal(viewerList.status, 200);
    const firstFileId = viewerList.data.files[0].id;

    assert.equal(
      (await viewerUser.request(`/api/rooms/${roomId}/files`, {
        method: 'POST',
        body: { name: 'helper.py' }
      })).status,
      403
    );
    assert.equal(
      (await viewerUser.request(`/api/rooms/${roomId}/files/${firstFileId}`, {
        method: 'PATCH',
        body: { name: 'hacked.py' }
      })).status,
      403
    );
    assert.equal(
      (await viewerUser.request(`/api/rooms/${roomId}/files/${firstFileId}`, {
        method: 'DELETE'
      })).status,
      403
    );

    // Viewer WS sending MSG_SYNC is closed with 4003
    const wsViewer = await connectWs({
      wsUrl: `${wsBaseUrl}/ws/rooms/${roomId}/files/${firstFileId}`,
      cookie: viewerUser.cookieHeader(),
      origin: 'http://localhost:5173'
    });
    const closed = new Promise((r) => wsViewer.once('close', (code) => r(code)));
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_SYNC);
    syncProtocol.writeSyncStep1(enc, new Y.Doc());
    wsViewer.send(encoding.toUint8Array(enc));
    assert.equal(await closed, 4003);
  });

  it('blocks unsafe names, case-insensitive duplicates, last-file deletion, and 50-entry cap', async () => {
    for (const bad of ['../evil.py', '/abs/path.py', 'a\\b.py', '.hidden.py', 'con.py', 'bad.js', 'a/b/c/d/e/f.py', '']) {
      const res = await alice.request(`/api/rooms/${roomId}/files`, {
        method: 'POST',
        body: { name: bad }
      });
      assert.equal(res.status, 400, `Expected 400 for "${bad}"`);
    }

    // Case-insensitive duplicate
    const dup = await alice.request(`/api/rooms/${roomId}/files`, {
      method: 'POST',
      body: { name: 'MAIN.PY' }
    });
    assert.equal(dup.status, 409);

    // Cannot delete last remaining file
    const listRes = await alice.request(`/api/rooms/${roomId}/files`);
    const onlyId = listRes.data.files[0].id;
    const delLast = await alice.request(`/api/rooms/${roomId}/files/${onlyId}`, {
      method: 'DELETE'
    });
    assert.equal(delLast.status, 400);

    // Create up to 50 entries total, 51st fails with 400
    for (let i = 2; i <= 50; i += 1) {
      const res = await alice.request(`/api/rooms/${roomId}/files`, {
        method: 'POST',
        body: { name: `file_${i}.cpp` }
      });
      assert.equal(res.status, 201);
    }
    const overCap = await alice.request(`/api/rooms/${roomId}/files`, {
      method: 'POST',
      body: { name: 'file_51.py' }
    });
    assert.equal(overCap.status, 400);
  });

  it('edits files separately, broadcasts updates, and prevents reconnecting/resaving deleted files', async () => {
    const listRes = await alice.request(`/api/rooms/${roomId}/files`);
    const file1 = listRes.data.files[0];
    const file2 = listRes.data.files[1];

    // Connect chat WS to verify files_updated broadcast
    const chatWs = await connectWs({
      wsUrl: `${wsBaseUrl}/ws/chat/${roomId}`,
      cookie: alice.cookieHeader(),
      origin: 'http://localhost:5173'
    });
    await new Promise((r) => chatWs.once('message', r)); // history

    const broadcastPromise = new Promise((resolve) => {
      chatWs.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.type === 'files_updated' && msg.action === 'rename') resolve(msg);
      });
    });

    // Edit file2 over Yjs WS, save before rename, and rename
    const ws2 = await connectWs({
      wsUrl: `${wsBaseUrl}/ws/rooms/${roomId}/files/${file2.id}`,
      cookie: alice.cookieHeader(),
      origin: 'http://localhost:5173'
    });
    const doc2 = new Y.Doc();
    await syncYDocOverWs(ws2, doc2);
    doc2.on('update', (u) => {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeUpdate(enc, u);
      ws2.send(encoding.toUint8Array(enc));
    });
    doc2.getText('monaco').insert(0, '// file2_only\n');
    await new Promise((r) => setTimeout(r, 80));

    const renameRes = await alice.request(`/api/rooms/${roomId}/files/${file2.id}`, {
      method: 'PATCH',
      body: { name: 'renamed_helper.cpp' }
    });
    assert.equal(renameRes.status, 200);
    await broadcastPromise;
    chatWs.close();

    // Verify file1 was NOT modified by file2 edits
    const f1Db = await query(`SELECT plain_text FROM room_files WHERE id = $1`, [file1.id]);
    assert.doesNotMatch(f1Db.rows[0].plain_text, /file2_only/);

    // Delete file2 while ws2 is open -> ws2 closes with 4004, cannot reconnect, and is not re-saved
    const closed4004 = new Promise((r) => ws2.once('close', (code) => r(code)));
    const delRes = await alice.request(`/api/rooms/${roomId}/files/${file2.id}`, {
      method: 'DELETE'
    });
    assert.equal(delRes.status, 200);
    assert.equal(await closed4004, 4004);

    await assert.rejects(
      () =>
        connectWs({
          wsUrl: `${wsBaseUrl}/ws/rooms/${roomId}/files/${file2.id}`,
          cookie: alice.cookieHeader(),
          origin: 'http://localhost:5173'
        }),
      /HTTP_404/
    );

    const checkDeleted = await query(`SELECT id FROM room_files WHERE id = $1`, [file2.id]);
    assert.equal(checkDeleted.rows.length, 0);
  });

  it('supports nested folders (create, rename/move, recursive delete) and multi-file Python/C++ execution', async () => {
    const r2 = await alice.request('/api/rooms', {
      method: 'POST',
      body: { title: 'Project Runner Room', language: 'python' }
    });
    const projRoomId = r2.data.room.id;
    await alice.request(`/api/rooms/${projRoomId}/files`);

    // Create nested folder & Python module
    const folderRes = await alice.request(`/api/rooms/${projRoomId}/files`, {
      method: 'POST',
      body: { name: 'pkg', isFolder: true }
    });
    assert.equal(folderRes.status, 201);
    const folderId = folderRes.data.file.id;

    const modRes = await alice.request(`/api/rooms/${projRoomId}/files`, {
      method: 'POST',
      body: { name: 'pkg/math_utils.py' }
    });
    assert.equal(modRes.status, 201);
    const modId = modRes.data.file.id;

    // Write helper function into pkg/math_utils.py via Yjs WS
    const wsMod = await connectWs({
      wsUrl: `${wsBaseUrl}/ws/rooms/${projRoomId}/files/${modId}`,
      cookie: alice.cookieHeader(),
      origin: 'http://localhost:5173'
    });
    const docMod = new Y.Doc();
    await syncYDocOverWs(wsMod, docMod);
    docMod.on('update', (u) => {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeUpdate(enc, u);
      wsMod.send(encoding.toUint8Array(enc));
    });
    docMod.getText('monaco').delete(0, docMod.getText('monaco').length);
    docMod.getText('monaco').insert(0, 'def add(a, b):\n    return a + b\n');
    await new Promise((r) => setTimeout(r, 80));
    wsMod.close();

    // Rename folder pkg -> lib, verify child path becomes lib/math_utils.py
    const renFolder = await alice.request(`/api/rooms/${projRoomId}/files/${folderId}`, {
      method: 'PATCH',
      body: { name: 'lib' }
    });
    assert.equal(renFolder.status, 200);
    const filesAfterRename = await alice.request(`/api/rooms/${projRoomId}/files`);
    assert.ok(filesAfterRename.data.files.some((f) => f.name === 'lib/math_utils.py'));

    // Run main.py importing from lib.math_utils in real Piston sandbox
    const mainFile = filesAfterRename.data.files.find((f) => f.name === 'main.py');
    const pyRun = await alice.request(`/api/rooms/${projRoomId}/execute`, {
      method: 'POST',
      body: {
        fileId: mainFile.id,
        language: 'python',
        code: 'from lib.math_utils import add\nprint("PY_SUM:", add(19, 23))\n'
      }
    });
    assert.equal(pyRun.status, 200);
    assert.equal(pyRun.data.result.run.stdout.trim(), 'PY_SUM: 42');

    // Also test C++ header #include "inc/calc.hpp"
    const hdrRes = await alice.request(`/api/rooms/${projRoomId}/files`, {
      method: 'POST',
      body: { name: 'inc/calc.hpp' }
    });
    assert.equal(hdrRes.status, 201);
    const hdrId = hdrRes.data.file.id;
    const wsHdr = await connectWs({
      wsUrl: `${wsBaseUrl}/ws/rooms/${projRoomId}/files/${hdrId}`,
      cookie: alice.cookieHeader(),
      origin: 'http://localhost:5173'
    });
    const docHdr = new Y.Doc();
    await syncYDocOverWs(wsHdr, docHdr);
    docHdr.on('update', (u) => {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeUpdate(enc, u);
      wsHdr.send(encoding.toUint8Array(enc));
    });
    docHdr.getText('monaco').delete(0, docHdr.getText('monaco').length);
    docHdr.getText('monaco').insert(0, 'inline int mul(int a, int b) { return a * b; }\n');
    await new Promise((r) => setTimeout(r, 120));
    await alice.request(`/api/rooms/${projRoomId}/files/${hdrId}/save`, { method: 'POST' });
    const hdrClosed = new Promise((r) => wsHdr.once('close', r));
    wsHdr.close();
    await hdrClosed;

    const cppEntry = await alice.request(`/api/rooms/${projRoomId}/files`, {
      method: 'POST',
      body: { name: 'app.cpp' }
    });
    assert.equal(cppEntry.status, 201);
    const cppRun = await alice.request(`/api/rooms/${projRoomId}/execute`, {
      method: 'POST',
      body: {
        fileId: cppEntry.data.file.id,
        language: 'cpp',
        code: '#include <iostream>\n#include "inc/calc.hpp"\nint main(){ std::cout << "CPP_MUL: " << mul(6, 7) << "\\n"; return 0; }\n'
      }
    });
    assert.equal(cppRun.status, 200);
    assert.equal(
      cppRun.data.result.compile.code,
      0,
      `C++ compile failed: ${cppRun.data.result.compile.stderr}`
    );
    assert.equal(cppRun.data.result.run.stdout.trim(), 'CPP_MUL: 42');

    // Recursive folder delete removes lib and lib/math_utils.py
    const delFolder = await alice.request(`/api/rooms/${projRoomId}/files/${folderId}`, {
      method: 'DELETE'
    });
    assert.equal(delFolder.status, 200);
    assert.ok(delFolder.data.deletedIds.includes(folderId));
    assert.ok(delFolder.data.deletedIds.includes(modId));
  });
});
