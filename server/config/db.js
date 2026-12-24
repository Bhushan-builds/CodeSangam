import pg from 'pg';

const { Pool } = pg;

let pool = null;

export function initPool(connectionString) {
  if (pool) return pool;
  pool = new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30000
  });
  return pool;
}

export function setPool(customPool) {
  pool = customPool;
}

export function getPool() {
  if (!pool) {
    throw new Error('Database pool has not been initialized');
  }
  return pool;
}

export async function query(text, params = []) {
  return getPool().query(text, params);
}
