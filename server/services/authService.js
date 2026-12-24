import bcrypt from 'bcrypt';
import { query } from '../config/db.js';

const BCRYPT_ROUNDS = Number(process.env.BCRYPT_ROUNDS || 12);
// Dummy hash used when email is not found so response timing stays uniform
const DUMMY_HASH = '$2b$12$C6UzMDM.H6dfI/f/IKxGhu6U3rX5sV5xQ1N3b4b5k6L7m8N9o0P1q';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function signup({ username, email, password }) {
  const normalizedEmail = email.trim().toLowerCase();
  const normalizedUsername = username.trim();

  const existing = await query(
    `SELECT id FROM users WHERE email = $1 OR username = $2`,
    [normalizedEmail, normalizedUsername]
  );

  if (existing.rows.length > 0) {
    throw new HttpError(409, 'Unable to create account with those details.');
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const result = await query(
    `INSERT INTO users (username, email, password_hash)
     VALUES ($1, $2, $3)
     RETURNING id, username, email, created_at`,
    [normalizedUsername, normalizedEmail, passwordHash]
  );

  return result.rows[0];
}

export async function login({ email, password }) {
  const normalizedEmail = email.trim().toLowerCase();
  const result = await query(
    `SELECT id, username, email, password_hash, created_at
     FROM users
     WHERE email = $1`,
    [normalizedEmail]
  );

  const user = result.rows[0];
  const hashToCompare = user ? user.password_hash : DUMMY_HASH;
  const isMatch = await bcrypt.compare(password, hashToCompare);

  if (!user || !isMatch) {
    throw new HttpError(401, 'Invalid email or password.');
  }

  return {
    id: user.id,
    username: user.username,
    email: user.email,
    created_at: user.created_at
  };
}

export async function getUserById(userId) {
  const result = await query(
    `SELECT id, username, email, created_at FROM users WHERE id = $1`,
    [userId]
  );
  return result.rows[0] || null;
}
