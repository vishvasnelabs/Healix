import { probeAll } from './sentinel.mjs';
import { pool } from './db.mjs';
const r = await probeAll('cli');
console.log(JSON.stringify(r, null, 2));
await pool.end();
