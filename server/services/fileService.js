import * as Y from 'yjs';
import { getPool, query } from '../config/db.js';
import { HttpError } from './authService.js';

export const MAX_FILES_PER_ROOM = 50;
export const MAX_FILENAME_LENGTH = 240;
export const MAX_PATH_DEPTH = 5;
export const MAX_TOTAL_PROJECT_BYTES = 500 * 1024;
const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._-]+$/;
const RESERVED_WIN_NAMES = new Set([
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9'
]);

function getStarterCode(language, isMain = false) {
  if (language === 'cpp') {
    return isMain
      ? '#include <iostream>\n\nint main() {\n    std::cout << "Hello from CodeSangam!" << std::endl;\n    return 0;\n}\n'
      : '// New C++ file\n';
  }
  return isMain
    ? '# Welcome to CodeSangam\n\ndef greet():\n    print("Hello from CodeSangam!")\n\ngreet()\n'
    : '# New Python file\n';
}

export function validateFileName(rawName, { isFolder = false } = {}) {
  if (typeof rawName !== 'string') {
    throw new HttpError(400, 'Path is required.');
  }
  const normalized = rawName.trim().replace(/\/+/g, '/');
  if (!normalized || normalized.length > MAX_FILENAME_LENGTH) {
    throw new HttpError(400, `Path must be 1–${MAX_FILENAME_LENGTH} characters.`);
  }
  if (
    normalized.startsWith('/') ||
    normalized.endsWith('/') ||
    normalized.includes('\\') ||
    normalized.includes('..')
  ) {
    throw new HttpError(400, 'Unsafe path: absolute paths, backslashes, and .. are blocked.');
  }

  const segments = normalized.split('/');
  if (segments.length > MAX_PATH_DEPTH) {
    throw new HttpError(400, `Folder depth cannot exceed ${MAX_PATH_DEPTH} levels.`);
  }

  for (const seg of segments) {
    if (!seg || seg.startsWith('.') || !SAFE_SEGMENT_RE.test(seg)) {
      throw new HttpError(
        400,
        'Unsafe path segment. Use only letters, numbers, dots, underscores, and hyphens.'
      );
    }
    const base = seg.toLowerCase().split('.')[0];
    if (RESERVED_WIN_NAMES.has(base)) {
      throw new HttpError(400, 'File or folder name is reserved.');
    }
  }

  if (isFolder) {
    return { name: normalized, language: 'folder', isFolder: true };
  }

  const leaf = segments[segments.length - 1].toLowerCase();
  if (leaf.endsWith('.py')) {
    return { name: normalized, language: 'python', isFolder: false };
  }
  if (leaf.endsWith('.cpp') || leaf.endsWith('.h') || leaf.endsWith('.hpp')) {
    return { name: normalized, language: 'cpp', isFolder: false };
  }
  throw new HttpError(400, 'File must end with .py, .cpp, .h, or .hpp.');
}

function buildInitialYjsPayload(language, isMain) {
  if (language === 'folder') {
    return { state: Buffer.alloc(0), plainText: '' };
  }
  const doc = new Y.Doc();
  const text = getStarterCode(language, isMain);
  doc.getText('monaco').insert(0, text);
  const state = Buffer.from(Y.encodeStateAsUpdate(doc));
  doc.destroy();
  return { state, plainText: text };
}

async function ensureParentFolders(client, roomId, fullPath) {
  const segments = fullPath.split('/');
  for (let i = 1; i < segments.length; i += 1) {
    const folderPath = segments.slice(0, i).join('/');
    const existing = await client.query(
      `SELECT id, is_folder FROM room_files WHERE room_id = $1 AND LOWER(name) = LOWER($2)`,
      [roomId, folderPath]
    );
    if (existing.rows.length > 0) {
      if (!existing.rows[0].is_folder) {
        throw new HttpError(409, `Cannot create folder "${folderPath}": a file with that name exists.`);
      }
      continue;
    }

    const countRes = await client.query(
      `SELECT COUNT(*)::int AS cnt FROM room_files WHERE room_id = $1`,
      [roomId]
    );
    if (countRes.rows[0].cnt >= MAX_FILES_PER_ROOM) {
      throw new HttpError(400, `Maximum of ${MAX_FILES_PER_ROOM} entries per room reached.`);
    }

    await client.query(
      `INSERT INTO room_files (room_id, name, language, is_folder, yjs_state, plain_text)
       VALUES ($1, $2, 'folder', TRUE, $3, '')`,
      [roomId, folderPath, Buffer.alloc(0)]
    );
  }
}

export async function ensureRoomHasFirstFile(roomId) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const roomRes = await client.query(
      `SELECT id, language FROM rooms WHERE id = $1 FOR UPDATE`,
      [roomId]
    );
    if (roomRes.rows.length === 0) {
      throw new HttpError(404, 'Room not found.');
    }

    const existing = await client.query(
      `SELECT id, room_id, name, language, is_folder, created_at, updated_at
       FROM room_files
       WHERE room_id = $1
       ORDER BY is_folder DESC, name ASC`,
      [roomId]
    );
    if (existing.rows.length > 0) {
      await client.query('COMMIT');
      return existing.rows;
    }

    const roomLang = roomRes.rows[0].language === 'cpp' ? 'cpp' : 'python';
    const defaultName = roomLang === 'cpp' ? 'main.cpp' : 'main.py';

    const legacyRes = await client.query(
      `SELECT yjs_state, plain_text FROM room_documents WHERE room_id = $1`,
      [roomId]
    );

    let state;
    let plainText;
    if (legacyRes.rows.length > 0 && legacyRes.rows[0].yjs_state) {
      state = legacyRes.rows[0].yjs_state;
      plainText = legacyRes.rows[0].plain_text || '';
    } else {
      ({ state, plainText } = buildInitialYjsPayload(roomLang, true));
    }

    const ins = await client.query(
      `INSERT INTO room_files (room_id, name, language, is_folder, yjs_state, plain_text)
       VALUES ($1, $2, $3, FALSE, $4, $5)
       RETURNING id, room_id, name, language, is_folder, created_at, updated_at`,
      [roomId, defaultName, roomLang, state, plainText]
    );

    await client.query('COMMIT');
    return ins.rows;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function listRoomFiles(roomId) {
  return ensureRoomHasFirstFile(roomId);
}

export async function getRoomFileMeta(roomId, fileId) {
  const res = await query(
    `SELECT id, room_id, name, language, is_folder, created_at, updated_at
     FROM room_files
     WHERE id = $1 AND room_id = $2`,
    [fileId, roomId]
  );
  return res.rows[0] || null;
}

export async function getRoomProjectFiles(roomId) {
  const res = await query(
    `SELECT id, name, language, plain_text
     FROM room_files
     WHERE room_id = $1 AND is_folder = FALSE
     ORDER BY created_at ASC`,
    [roomId]
  );
  return res.rows;
}

export async function createRoomFile({ roomId, rawName, isFolder = false }) {
  const { name, language } = validateFileName(rawName, { isFolder });
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const roomRes = await client.query(
      `SELECT id FROM rooms WHERE id = $1 FOR UPDATE`,
      [roomId]
    );
    if (roomRes.rows.length === 0) {
      throw new HttpError(404, 'Room not found.');
    }

    await ensureParentFolders(client, roomId, name);

    const countRes = await client.query(
      `SELECT COUNT(*)::int AS cnt FROM room_files WHERE room_id = $1`,
      [roomId]
    );
    if (countRes.rows[0].cnt >= MAX_FILES_PER_ROOM) {
      throw new HttpError(400, `Maximum of ${MAX_FILES_PER_ROOM} entries per room reached.`);
    }

    const dupRes = await client.query(
      `SELECT id FROM room_files WHERE room_id = $1 AND LOWER(name) = LOWER($2)`,
      [roomId, name]
    );
    if (dupRes.rows.length > 0) {
      throw new HttpError(409, 'A file or folder with that path already exists.');
    }

    const { state, plainText } = buildInitialYjsPayload(language, false);
    const ins = await client.query(
      `INSERT INTO room_files (room_id, name, language, is_folder, yjs_state, plain_text)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, room_id, name, language, is_folder, created_at, updated_at`,
      [roomId, name, language, isFolder, state, plainText]
    );

    await client.query('COMMIT');
    return ins.rows[0];
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      throw new HttpError(409, 'A file or folder with that path already exists.');
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function renameRoomFile({ roomId, fileId, rawName }) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT id FROM rooms WHERE id = $1 FOR UPDATE`, [roomId]);

    const existingRes = await client.query(
      `SELECT id, name, is_folder FROM room_files WHERE id = $1 AND room_id = $2`,
      [fileId, roomId]
    );
    if (existingRes.rows.length === 0) {
      throw new HttpError(404, 'File or folder not found.');
    }

    const target = existingRes.rows[0];
    const { name, language } = validateFileName(rawName, { isFolder: target.is_folder });

    if (target.is_folder && name.toLowerCase().startsWith(`${target.name.toLowerCase()}/`)) {
      throw new HttpError(400, 'Cannot move a folder inside itself.');
    }

    await ensureParentFolders(client, roomId, name);

    const dupRes = await client.query(
      `SELECT id FROM room_files
       WHERE room_id = $1 AND LOWER(name) = LOWER($2) AND id <> $3`,
      [roomId, name, fileId]
    );
    if (dupRes.rows.length > 0) {
      throw new HttpError(409, 'Another file or folder with that path already exists.');
    }

    if (!target.is_folder) {
      const upd = await client.query(
        `UPDATE room_files
         SET name = $1, language = $2, updated_at = NOW()
         WHERE id = $3 AND room_id = $4
         RETURNING id, room_id, name, language, is_folder, created_at, updated_at`,
        [name, language, fileId, roomId]
      );
      await client.query('COMMIT');
      return upd.rows[0];
    }

    // Folder rename/move: update folder and all descendants
    const oldPrefix = `${target.name}/`;
    const childrenRes = await client.query(
      `SELECT id, name FROM room_files
       WHERE room_id = $1 AND LOWER(name) LIKE LOWER($2)`,
      [roomId, `${oldPrefix}%`]
    );

    for (const child of childrenRes.rows) {
      const suffix = child.name.slice(oldPrefix.length);
      const nextChildPath = `${name}/${suffix}`;
      if (nextChildPath.length > MAX_FILENAME_LENGTH) {
        throw new HttpError(400, 'Resulting nested path exceeds maximum length.');
      }
      if (nextChildPath.split('/').length > MAX_PATH_DEPTH) {
        throw new HttpError(400, `Resulting nested depth exceeds ${MAX_PATH_DEPTH} levels.`);
      }
      const collision = await client.query(
        `SELECT id FROM room_files WHERE room_id = $1 AND LOWER(name) = LOWER($2) AND id <> $3`,
        [roomId, nextChildPath, child.id]
      );
      if (collision.rows.length > 0) {
        throw new HttpError(409, `Path conflict at "${nextChildPath}".`);
      }
    }

    const updFolder = await client.query(
      `UPDATE room_files
       SET name = $1, updated_at = NOW()
       WHERE id = $2 AND room_id = $3
       RETURNING id, room_id, name, language, is_folder, created_at, updated_at`,
      [name, fileId, roomId]
    );

    for (const child of childrenRes.rows) {
      const suffix = child.name.slice(oldPrefix.length);
      const nextChildPath = `${name}/${suffix}`;
      await client.query(
        `UPDATE room_files SET name = $1, updated_at = NOW() WHERE id = $2`,
        [nextChildPath, child.id]
      );
    }

    await client.query('COMMIT');
    return updFolder.rows[0];
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      throw new HttpError(409, 'Another file or folder with that path already exists.');
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function deleteRoomFile({ roomId, fileId }) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT id FROM rooms WHERE id = $1 FOR UPDATE`, [roomId]);

    const targetRes = await client.query(
      `SELECT id, name, is_folder FROM room_files WHERE id = $1 AND room_id = $2`,
      [fileId, roomId]
    );
    if (targetRes.rows.length === 0) {
      throw new HttpError(404, 'File or folder not found.');
    }
    const target = targetRes.rows[0];

    let idsToDelete = [target.id];
    if (target.is_folder) {
      const descRes = await client.query(
        `SELECT id FROM room_files WHERE room_id = $1 AND LOWER(name) LIKE LOWER($2)`,
        [roomId, `${target.name}/%`]
      );
      idsToDelete = idsToDelete.concat(descRes.rows.map((r) => r.id));
    }

    const remainingFilesRes = await client.query(
      `SELECT COUNT(*)::int AS cnt
       FROM room_files
       WHERE room_id = $1 AND is_folder = FALSE AND NOT (id = ANY($2::uuid[]))`,
      [roomId, idsToDelete]
    );
    if (remainingFilesRes.rows[0].cnt < 1) {
      throw new HttpError(400, 'Cannot delete the last remaining code file in a room.');
    }

    await client.query(
      `DELETE FROM room_files WHERE room_id = $1 AND id = ANY($2::uuid[])`,
      [roomId, idsToDelete]
    );

    await client.query('COMMIT');
    return { deletedId: target.id, deletedIds: idsToDelete };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
