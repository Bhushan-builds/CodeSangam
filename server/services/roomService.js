import crypto from 'node:crypto';
import { getPool, query } from '../config/db.js';
import { HttpError } from './authService.js';

function generateInviteToken() {
  return crypto.randomBytes(24).toString('base64url');
}

function hashInviteToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function createRoom({ title, language, ownerId }) {
  const roomId = crypto.randomUUID();
  const inviteToken = generateInviteToken();
  const inviteTokenHash = hashInviteToken(inviteToken);

  const client = await getPool().connect();
  try {
    await client.query('BEGIN');

    const roomResult = await client.query(
      `INSERT INTO rooms (id, title, language, owner_id, invite_token_hash)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, title, language, owner_id, status, completed_at, created_at, updated_at`,
      [roomId, title.trim(), language, ownerId, inviteTokenHash]
    );

    await client.query(
      `INSERT INTO room_members (room_id, user_id, role)
       VALUES ($1, $2, 'owner')`,
      [roomId, ownerId]
    );

    await client.query('COMMIT');
    return {
      room: { ...roomResult.rows[0], role: 'owner' },
      inviteToken
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function listUserRooms(userId) {
  const result = await query(
    `SELECT r.id, r.title, r.language, r.owner_id, r.status, r.completed_at, r.created_at, r.updated_at, rm.role
     FROM rooms r
     INNER JOIN room_members rm ON rm.room_id = r.id
     WHERE rm.user_id = $1
     ORDER BY r.updated_at DESC`,
    [userId]
  );
  return result.rows;
}

export async function getRoomDetails(roomId, currentUserRole) {
  const roomResult = await query(
    `SELECT id, title, language, owner_id, status, completed_at, created_at, updated_at
     FROM rooms
     WHERE id = $1`,
    [roomId]
  );

  if (roomResult.rows.length === 0) {
    throw new HttpError(404, 'Room not found.');
  }

  const membersResult = await query(
    `SELECT u.id, u.username, rm.role, rm.joined_at
     FROM room_members rm
     INNER JOIN users u ON u.id = rm.user_id
     WHERE rm.room_id = $1
     ORDER BY rm.joined_at ASC`,
    [roomId]
  );

  return {
    ...roomResult.rows[0],
    role: currentUserRole,
    members: membersResult.rows
  };
}

export async function joinRoomByToken({ inviteToken, userId }) {
  const tokenHash = hashInviteToken(inviteToken.trim());
  const roomResult = await query(
    `SELECT id, title, language, owner_id, status, completed_at, created_at, updated_at
     FROM rooms
     WHERE invite_token_hash = $1`,
    [tokenHash]
  );

  if (roomResult.rows.length === 0) {
    throw new HttpError(404, 'Invalid or expired invite link.');
  }

  const room = roomResult.rows[0];
  if (room.status === 'completed') {
    throw new HttpError(403, 'This room is completed and no longer accepts new invites.');
  }

  await query(
    `INSERT INTO room_members (room_id, user_id, role)
     VALUES ($1, $2, 'editor')
     ON CONFLICT (room_id, user_id) DO NOTHING`,
    [room.id, userId]
  );

  return room;
}

export async function removeMember({ roomId, targetUserId, requesterId }) {
  if (targetUserId === requesterId) {
    throw new HttpError(400, 'Room owner cannot remove themselves.');
  }

  const client = await getPool().connect();
  try {
    await client.query('BEGIN');

    const ownerCheck = await client.query(
      `SELECT owner_id FROM rooms WHERE id = $1`,
      [roomId]
    );
    if (ownerCheck.rows.length === 0) {
      throw new HttpError(404, 'Room not found.');
    }
    if (ownerCheck.rows[0].owner_id !== requesterId) {
      throw new HttpError(403, 'Only the room owner can remove members.');
    }

    const delRes = await client.query(
      `DELETE FROM room_members
       WHERE room_id = $1 AND user_id = $2
       RETURNING user_id`,
      [roomId, targetUserId]
    );

    if (delRes.rows.length === 0) {
      throw new HttpError(404, 'Member not found in this room.');
    }

    // Rotate invite token so the removed user cannot rejoin with the old invite link
    const inviteToken = generateInviteToken();
    const inviteTokenHash = hashInviteToken(inviteToken);
    await client.query(
      `UPDATE rooms
       SET invite_token_hash = $1, updated_at = NOW()
       WHERE id = $2`,
      [inviteTokenHash, roomId]
    );

    await client.query('COMMIT');
    return { inviteToken };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function resetInviteToken(roomId) {
  const inviteToken = generateInviteToken();
  const inviteTokenHash = hashInviteToken(inviteToken);

  const result = await query(
    `UPDATE rooms
     SET invite_token_hash = $1, updated_at = NOW()
     WHERE id = $2
     RETURNING id`,
    [inviteTokenHash, roomId]
  );

  if (result.rows.length === 0) {
    throw new HttpError(404, 'Room not found.');
  }

  return { inviteToken };
}

export async function setRoomStatus({ roomId, status }) {
  const completedAtSql = status === 'completed' ? 'NOW()' : 'NULL';
  const result = await query(
    `UPDATE rooms
     SET status = $1, completed_at = ${completedAtSql}, updated_at = NOW()
     WHERE id = $2
     RETURNING id, title, language, owner_id, status, completed_at, created_at, updated_at`,
    [status, roomId]
  );

  if (result.rows.length === 0) {
    throw new HttpError(404, 'Room not found.');
  }

  return result.rows[0];
}

export async function leaveRoom({ roomId, userId }) {
  const roomResult = await query(`SELECT owner_id FROM rooms WHERE id = $1`, [roomId]);
  if (roomResult.rows.length === 0) {
    throw new HttpError(404, 'Room not found.');
  }
  if (roomResult.rows[0].owner_id === userId) {
    throw new HttpError(400, 'Room owner cannot leave the room. Delete it instead.');
  }

  const delRes = await query(
    `DELETE FROM room_members WHERE room_id = $1 AND user_id = $2 RETURNING user_id`,
    [roomId, userId]
  );
  if (delRes.rows.length === 0) {
    throw new HttpError(404, 'You are not a member of this room.');
  }
  return { ok: true };
}

export async function deleteRoom({ roomId, requesterId, confirmTitle }) {
  const roomResult = await query(`SELECT id, title, owner_id FROM rooms WHERE id = $1`, [roomId]);
  if (roomResult.rows.length === 0) {
    throw new HttpError(404, 'Room not found.');
  }
  const room = roomResult.rows[0];
  if (room.owner_id !== requesterId) {
    throw new HttpError(403, 'Only the room owner can delete this room.');
  }
  if (String(confirmTitle ?? '').trim() !== room.title.trim()) {
    throw new HttpError(400, 'Confirmation title does not match the room name.');
  }

  await query(`DELETE FROM rooms WHERE id = $1`, [roomId]);
  return { ok: true, id: room.id };
}

export async function exportRoomFiles(roomId) {
  const roomResult = await query(`SELECT id, title FROM rooms WHERE id = $1`, [roomId]);
  if (roomResult.rows.length === 0) {
    throw new HttpError(404, 'Room not found.');
  }
  const filesResult = await query(
    `SELECT id, name, is_folder, plain_text
     FROM room_files
     WHERE room_id = $1
     ORDER BY is_folder DESC, name ASC`,
    [roomId]
  );
  return {
    title: roomResult.rows[0].title,
    files: filesResult.rows
  };
}
