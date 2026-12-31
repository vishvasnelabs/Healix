import pg from 'pg';
import { databaseUrl } from './secrets.mjs';
const { Pool } = pg;
const role = process.env.SWARM_PROCESS_ROLE || 'api';
const poolMax = Number(process.env.SWARM_DB_POOL_MAX || (role === 'worker' ? 5 : 10));
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL || databaseUrl() || undefined,
  max: poolMax,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
  // a locked table must surface as an error, not as a probe that never returns
  statement_timeout: Number(process.env.SWARM_DB_TIMEOUT_MS || 5000),
  query_timeout: Number(process.env.SWARM_DB_TIMEOUT_MS || 5000),
});
pool.on('error', (e) => {
  console.error('[db] idle client error:', String(e?.message || e));
});
export const q = (t, p) => pool.query(t, p);


/** Run `fn(client)` inside BEGIN/COMMIT; rollback on any error. */
export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const out = await fn(client);
    await client.query('commit');
    return out;
  } catch (e) {
    await client.query('rollback').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
