import { query } from '../config/db.js';

export async function requireRoomMember(req, res, next) {
  const { roomId } = req.params;
  const userId = req.user?.id;

  if (!userId) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  try {
    const result = await query(
      `SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2`,
      [roomId, userId]
    );

    if (result.rows.length === 0) {
      return res.status(403).json({ error: 'Access denied to this room.' });
    }

    req.roomRole = result.rows[0].role;
    return next();
  } catch (err) {
    return next(err);
  }
}

export function requireRoomOwner(req, res, next) {
  if (req.roomRole !== 'owner') {
    return res.status(403).json({ error: 'Only the room owner can perform this action.' });
  }
  return next();
}

export function requireRoomEditor(req, res, next) {
  if (req.roomRole !== 'owner' && req.roomRole !== 'editor') {
    return res.status(403).json({ error: 'Viewers cannot modify files.' });
  }
  return next();
}

export async function requireRoomActive(req, res, next) {
  const { roomId } = req.params;
  try {
    const result = await query(`SELECT status FROM rooms WHERE id = $1`, [roomId]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Room not found.' });
    }
    if (result.rows[0].status === 'completed') {
      return res.status(403).json({ error: 'This room is completed and read-only.' });
    }
    return next();
  } catch (err) {
    return next(err);
  }
}
