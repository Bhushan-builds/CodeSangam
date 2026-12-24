import * as Y from 'yjs';
import { query } from '../config/db.js';
import { HttpError } from './authService.js';
import { ensureRoomHasFirstFile } from './fileService.js';

export const MAX_DOC_TEXT_LENGTH = 200_000;
export const MAX_DOC_STATE_BYTES = 512 * 1024;

export async function loadFileDoc(roomId, fileId) {
  const res = await query(
    `SELECT yjs_state FROM room_files WHERE id = $1 AND room_id = $2`,
    [fileId, roomId]
  );

  if (res.rows.length === 0) {
    throw new HttpError(404, 'File not found.');
  }

  const doc = new Y.Doc();
  if (res.rows[0].yjs_state) {
    Y.applyUpdate(doc, new Uint8Array(res.rows[0].yjs_state));
  }
  return doc;
}

export async function saveFileDoc(fileId, doc) {
  const state = Y.encodeStateAsUpdate(doc);
  const plainText = doc.getText('monaco').toString();

  if (plainText.length > MAX_DOC_TEXT_LENGTH || state.byteLength > MAX_DOC_STATE_BYTES) {
    throw new Error('Document exceeds maximum allowed size.');
  }

  // UPDATE only: a deleted file must never be re-created by a late save
  await query(
    `UPDATE room_files
     SET yjs_state = $1, plain_text = $2, updated_at = NOW()
     WHERE id = $3`,
    [Buffer.from(state), plainText, fileId]
  );
}

export async function loadOrInitRoomDoc(roomId) {
  const files = await ensureRoomHasFirstFile(roomId);
  return loadFileDoc(roomId, files[0].id);
}

export async function saveRoomDoc(roomId, doc) {
  const files = await ensureRoomHasFirstFile(roomId);
  return saveFileDoc(files[0].id, doc);
}
