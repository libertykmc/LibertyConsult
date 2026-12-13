import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, cp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Pool } from 'pg';
import { migrate } from '../scripts/migrate';

test('documented pg_dump/pg_restore and storage backup restore a consistent fixture', async () => {
  const value = process.env.TEST_DATABASE_URL;
  if (!value) throw new Error('TEST_DATABASE_URL is required');
  const url = new URL(value);
  if (
    !url.pathname.endsWith('_test') ||
    url.pathname === new URL(process.env.DATABASE_URL ?? value).pathname
  )
    throw new Error('A distinct test database is required');
  const schema = `backup_${randomUUID().replace(/-/g, '')}`;
  const target = `liberty_restore_${randomUUID().replace(/-/g, '')}_test`;
  const root = new Pool({ connectionString: value });
  const folder = await mkdtemp(join(tmpdir(), 'liberty-backup-'));
  let restored: Pool | undefined;
  let source: Pool | undefined;
  let targetCreated = false;
  try {
    await root.query(`CREATE SCHEMA ${schema}`);
    url.searchParams.set('options', `-c search_path=${schema}`);
    await migrate(url.toString());
    source = new Pool({ connectionString: url.toString() });
    const uid = randomUUID(),
      cid = randomUUID(),
      mid = randomUUID(),
      comment = randomUUID(),
      fid = randomUUID();
    await source.query(
      `INSERT INTO users(id,full_name,email,password_hash,role) VALUES($1,'Backup user','backup@test.invalid','fixture','admin')`,
      [uid],
    );
    await source.query(
      `INSERT INTO clients(id,type,display_name,responsible_id,created_by) VALUES($1,'individual','Backup client',$2,$2)`,
      [cid, uid],
    );
    await source.query(
      `INSERT INTO matters(id,client_id,subject,description,responsible_id,created_by) VALUES($1,$2,'Backup matter','Fixture',$3,$3)`,
      [mid, cid, uid],
    );
    await source.query(
      `INSERT INTO comments(id,matter_id,author_id,body) VALUES($1,$2,$3,'Fixture comment')`,
      [comment, mid, uid],
    );
    const key = `${fid}.pdf`;
    const content = Buffer.from('%PDF-1.4\nBackup fixture\n%%EOF');
    await source.query(
      `INSERT INTO files(id,original_name,storage_key,mime_type,size_bytes,uploaded_by,status)
      VALUES($1,'fixture.pdf',$2,'application/pdf',$3,$4,'ready')`,
      [fid, key, content.length, uid],
    );
    await source.query('INSERT INTO comment_attachments(comment_id,file_id) VALUES($1,$2)', [
      comment,
      fid,
    ]);
    const storage = join(folder, 'original-storage');
    await mkdir(storage);
    await writeFile(join(storage, key), content);
    // Условия инструкции соблюдены: в fixture нет параллельных писателей.
    const env = {
      ...process.env,
      PGHOST: url.hostname || 'localhost',
      PGPORT: url.port || '5432',
      PGUSER: decodeURIComponent(url.username) || process.env.PGUSER || process.env.USER,
      PGPASSWORD: decodeURIComponent(url.password) || process.env.PGPASSWORD,
      PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
      PGOPTIONS: '',
    };
    const dump = join(folder, 'database.dump');
    execFileSync(
      'pg_dump',
      ['--format=custom', `--schema=${schema}`, '--no-owner', '--no-acl', `--file=${dump}`],
      { env, stdio: 'pipe' },
    );
    await cp(storage, join(folder, 'backup-storage'), { recursive: true });
    const listing = execFileSync('pg_restore', ['--list', dump], { encoding: 'utf8' });
    assert.match(listing, /comment_attachments/);
    await root.query(`CREATE DATABASE ${target}`);
    targetCreated = true;
    execFileSync(
      'pg_restore',
      ['--exit-on-error', '--no-owner', '--no-acl', `--dbname=${target}`, dump],
      { env, stdio: 'pipe' },
    );
    const targetUrl = new URL(value);
    targetUrl.pathname = `/${target}`;
    targetUrl.searchParams.set('options', `-c search_path=${schema}`);
    restored = new Pool({ connectionString: targetUrl.toString() });
    await cp(join(folder, 'backup-storage'), join(folder, 'restored-storage'), { recursive: true });
    assert.equal(
      (await restored.query('SELECT display_name FROM clients')).rows[0].display_name,
      'Backup client',
    );
    const row = (
      await restored.query(
        `SELECT f.storage_key FROM files f JOIN comment_attachments ca ON ca.file_id=f.id
      JOIN comments c ON c.id=ca.comment_id WHERE c.matter_id=$1`,
        [mid],
      )
    ).rows[0];
    assert.deepEqual(await readFile(join(folder, 'restored-storage', row.storage_key)), content);
    assert.equal(
      (await restored.query('SELECT count(*) FROM schema_migrations')).rows[0].count,
      '2',
    );
  } finally {
    if (source) await source.end();
    if (restored) await restored.end();
    await root.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    if (targetCreated) await root.query(`DROP DATABASE ${target}`);
    await root.end();
    await rm(folder, { recursive: true, force: true });
  }
});
