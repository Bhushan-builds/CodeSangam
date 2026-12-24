import { query } from '../config/db.js';
import { HttpError } from './authService.js';

export const MAX_CHAT_LENGTH = 500;
export const CHAT_HISTORY_LIMIT = 50;

export async function getRecentMessages(roomId, limit = CHAT_HISTORY_LIMIT) {
  const res = await query(
    `SELECT id, room_id, user_id, sender_username, content, created_at
     FROM room_messages
     WHERE room_id = $1
     ORDER BY created_at DESC
     LIMIT $2`,
    [roomId, limit]
  );

  return res.rows.reverse().map((row) => ({
    id: row.id,
    roomId: row.room_id,
    userId: row.user_id,
    username: row.sender_username,
    content: row.content,
    createdAt: row.created_at
  }));
}

export async function saveMessage({ roomId, userId, username, content }) {
  if (typeof content !== 'string') {
    throw new HttpError(400, 'Message must be text.');
  }
  const trimmed = content.trim();
  if (!trimmed) {
    throw new HttpError(400, 'Message cannot be empty.');
  }
  if (trimmed.length > MAX_CHAT_LENGTH) {
    throw new HttpError(400, `Message exceeds ${MAX_CHAT_LENGTH} character limit.`);
  }

  const res = await query(
    `INSERT INTO room_messages (room_id, user_id, sender_username, content)
     VALUES ($1, $2, $3, $4)
     RETURNING id, room_id, user_id, sender_username, content, created_at`,
    [roomId, userId, username, trimmed]
  );

  const row = res.rows[0];
  return {
    id: row.id,
    roomId: row.room_id,
    userId: row.user_id,
    username: row.sender_username,
    content: row.content,
    createdAt: row.created_at
  };
}
