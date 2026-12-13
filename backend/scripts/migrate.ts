import 'dotenv/config';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Pool } from 'pg';

export async function migrate(url: string) {
  const pool = new Pool({ connectionString: url });
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock(67201942)');
    await c.query(`CREATE TABLE IF NOT EXISTS schema_migrations(
      name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    for (const name of (await readdir(resolve(process.cwd(), 'migrations')))
      .filter((n) => /^\d+.*\.sql$/.test(n))
      .sort()) {
      const path = resolve(process.cwd(), 'migrations', name);
      const sql = await readFile(path, 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const old = (await c.query('SELECT checksum FROM schema_migrations WHERE name=$1', [name]))
        .rows[0];
      if (old) {
        if (old.checksum !== checksum) throw new Error(`Migration checksum changed: ${name}`);
        continue;
      }
      await c.query(sql);
      await c.query('INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)', [name, checksum]);
      console.log(`Applied ${name}`);
    }
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
    await pool.end();
  }
}
if (require.main === module) {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL required');
  migrate(process.env.DATABASE_URL).catch(() => {
    console.error('Migration failed; no changes committed');
    process.exitCode = 1;
  });
}
