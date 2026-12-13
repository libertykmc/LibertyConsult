import 'reflect-metadata';
import { createServer } from 'node:http';
import 'dotenv/config';
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { Pool } from 'pg';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { migrate } from '../scripts/migrate';
import { hashPassword, tokenHash } from '../src/auth';
import type { Db } from '../src/db';

let app: INestApplication;
let db: Db;
let server: any;
let rootPool: Pool;
let schema: string;
let uploads: string;
const users: Record<string, { id: string; token: string }> = {};
let client: any;
let matter: any;
let task: any;
let file: any;
const password = 'Integration-test-password-2026';
const bearer = (name: string) => `Bearer ${users[name].token}`;
const api = (method: 'get' | 'post' | 'patch' | 'put', path: string, actor = 'admin') =>
  request(server)[method](`/api${path}`).set('Authorization', bearer(actor));

before(async () => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url)
    throw new Error(
      'TEST_DATABASE_URL is required; integration tests never use the application database',
    );
  const parsed = new URL(url);
  if (
    !parsed.pathname.endsWith('_test') ||
    parsed.pathname === new URL(process.env.DATABASE_URL ?? url).pathname
  )
    throw new Error('Use a distinct database with a name ending in _test');
  schema = `test_${randomUUID().replace(/-/g, '')}`;
  rootPool = new Pool({ connectionString: url });
  await rootPool.query(`CREATE SCHEMA ${schema}`);
  parsed.searchParams.set('options', `-c search_path=${schema}`);
  process.env.DATABASE_URL = parsed.toString();
  process.env.LOGIN_MAX_ATTEMPTS = '100';
  uploads = await mkdtemp(join(tmpdir(), 'liberty-uploads-'));
  process.env.UPLOAD_DIR = uploads;
  process.env.MAX_FILE_BYTES = '1048576';
  await migrate(process.env.DATABASE_URL);
  await migrate(process.env.DATABASE_URL);
  const bootstrapEnv = {
    ...process.env,
    ADMIN_NAME: 'admin',
    ADMIN_EMAIL: 'admin@test.invalid',
    ADMIN_PASSWORD: password,
  };
  execFileSync(process.execPath, ['dist/scripts/create-admin.js'], {
    env: bootstrapEnv,
    stdio: 'pipe',
  });
  assert.equal(
    spawnSync(process.execPath, ['dist/scripts/create-admin.js'], {
      env: bootstrapEnv,
      stdio: 'pipe',
    }).status,
    1,
  );
  const appModule = await import('../src/app.js');
  const dbModule = await import('../src/db.js');
  app = await appModule.createApp(false);
  db = app.get(dbModule.Db);
  server = app.getHttpServer();
  const hash = await hashPassword(password);
  for (const [name, role] of Object.entries({
    admin: 'admin',
    manager: 'manager',
    alice: 'lawyer',
    bob: 'lawyer',
    stranger: 'lawyer',
  })) {
    let id = randomUUID();
    if (name === 'admin')
      id = (await db.query("SELECT id FROM users WHERE email='admin@test.invalid'")).rows[0].id;
    else
      await db.query(
        'INSERT INTO users(id,full_name,email,password_hash,role) VALUES($1,$2,$3,$4,$5)',
        [id, name, `${name}@test.invalid`, hash, role],
      );
    const res = await request(server)
      .post('/api/auth/login')
      .send({ email: `${name}@test.invalid`, password })
      .expect(200);
    users[name] = { id, token: res.body.token };
  }
});
after(async () => {
  if (app) await app.close();
  if (rootPool) {
    if (schema) await rootPool.query(`DROP SCHEMA ${schema} CASCADE`);
    await rootPool.end();
  }
  if (uploads) await rm(uploads, { recursive: true, force: true });
});

test('health and documented API; protected requests reject missing credentials', async () => {
  await request(server).get('/api/health').expect(200);
  await request(server).get('/api/clients').expect(401);
  const doc = await request(server).get('/api/openapi.json').expect(200);
  assert.ok(doc.body.paths['/api/matters/{id}/status']);
  assert.ok(doc.body.components.schemas.ClientCreateDto.properties.display_name);
});
test('local HTTP works without forced HTTPS; production keeps HTTPS security headers', async () => {
  const local = await request(server).get('/api/health').expect(200);
  assert.ok(!local.headers['content-security-policy'].includes('upgrade-insecure-requests'));
  assert.equal(local.headers['strict-transport-security'], undefined);
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  let production: INestApplication | undefined;
  try {
    const { createApp } = await import('../src/app.js');
    production = await createApp(false);
    const res = await request(production.getHttpServer()).get('/api/health').expect(200);
    assert.ok(res.headers['content-security-policy'].includes('upgrade-insecure-requests'));
    assert.ok(res.headers['strict-transport-security']);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
    if (production) await production.close();
  }
});
test('login errors are generic; passwords and session hashes are never returned', async () => {
  await request(server)
    .post('/api/auth/login')
    .send({ email: 'nobody@test.invalid', password: 'incorrect' })
    .expect(401);
  const me = await api('get', '/auth/me').expect(200);
  assert.equal(me.body.password_hash, undefined);
  assert.equal(me.body.role, 'admin');
  const rows = await api('get', '/employees').expect(200);
  assert.equal(rows.body[0].password_hash, undefined);
  assert.equal((await api('get', '/employees', 'alice')).body[0].email, undefined);
});
test('DTOs reject unknown fields, invalid IDs and unbounded pagination', async () => {
  await api('post', '/clients', 'alice')
    .send({ type: 'individual', display_name: 'Test', is_admin: true })
    .expect(400);
  await api('get', '/clients/not-a-uuid', 'alice').expect(400);
  await api('get', '/clients?limit=10000', 'alice').expect(400);
  await api('post', '/clients', 'alice')
    .send({ type: 'individual', display_name: 'Test', responsible_id: null })
    .expect(400);
  await api('post', '/clients', 'alice')
    .set('Content-Type', 'application/json')
    .send('{invalid-json')
    .expect(400);
});
test('only admin creates employees and protects the last active administrator', async () => {
  const dto = { full_name: 'New lawyer', email: 'new@test.invalid', password, role: 'lawyer' };
  await api('post', '/employees', 'manager').send(dto).expect(403);
  const res = await api('post', '/employees').send(dto).expect(201);
  assert.equal(res.body.password_hash, undefined);
  await api('patch', `/employees/${users.admin.id}`)
    .send({ version: 1, role: 'lawyer' })
    .expect(409);
  await api('post', `/employees/${users.admin.id}/deactivate`).send({ version: 1 }).expect(409);
});
test('lawyer creates a client; contacts normalize and conflict checks work', async () => {
  client = (
    await api('post', '/clients', 'alice')
      .send({ type: 'individual', display_name: 'Иванов Сергей' })
      .expect(201)
  ).body;
  assert.equal(client.responsible_id, users.alice.id);
  await api('get', `/clients/${client.id}`, 'stranger').expect(404);
  const contacts = await api('put', `/clients/${client.id}/contacts`, 'alice')
    .send({
      version: client.version,
      contacts: [
        { kind: 'phone', value: '+7 (999) 123-45-67', is_primary: true },
        { kind: 'email', value: 'Client@Example.COM', is_primary: true },
      ],
    })
    .expect(200);
  client.version = contacts.body.version;
  assert.equal(
    contacts.body.contacts.find((c: any) => c.kind === 'phone').normalized_value,
    '79991234567',
  );
  await api('put', `/clients/${client.id}/contacts`, 'alice')
    .send({
      version: client.version,
      contacts: [
        { kind: 'phone', value: '79991234567', is_primary: true },
        { kind: 'phone', value: '+7 999 1234567' },
      ],
    })
    .expect(400);
  await api('patch', `/clients/${client.id}`, 'alice')
    .send({ version: 1, note: 'stale' })
    .expect(409);
  assert.equal((await api('get', '/clients?q=7999123', 'alice')).body.length, 1);
  assert.equal((await api('get', '/clients?q=Иванов', 'stranger')).body.length, 0);
});
test('legal entities and independent client/matter owners are supported', async () => {
  const res = await api('post', '/clients')
    .send({
      type: 'legal_entity',
      display_name: 'ООО Альфа',
      inn: '1234567890',
      kpp: '123456789',
      ogrn: '1234567890123',
      responsible_id: users.bob.id,
    })
    .expect(201);
  await api('post', '/matters', 'alice')
    .send({ client_id: res.body.id, subject: 'No access', description: 'Denied' })
    .expect(404);
  const m = await api('post', '/matters')
    .send({
      client_id: res.body.id,
      subject: 'Договор',
      description: 'Проверка',
      responsible_id: users.alice.id,
    })
    .expect(201);
  assert.equal(m.body.responsible_id, users.alice.id);
});
test('matter lifecycle requires valid transitions and a waiting reason', async () => {
  matter = (
    await api('post', '/matters', 'alice')
      .send({
        client_id: client.id,
        subject: 'Взыскание долга',
        description: 'Клиент предоставил договор',
        due_date: '2026-12-20',
      })
      .expect(201)
  ).body;
  assert.equal(matter.due_date, '2026-12-20');
  await api('post', `/matters/${matter.id}/status`, 'alice')
    .send({ version: matter.version, status: 'closed' })
    .expect(409);
  matter = (
    await api('post', `/matters/${matter.id}/status`, 'alice')
      .send({ version: matter.version, status: 'in_progress' })
      .expect(201)
  ).body;
  await api('post', `/matters/${matter.id}/status`, 'alice')
    .send({ version: matter.version, status: 'waiting' })
    .expect(400);
  matter = (
    await api('post', `/matters/${matter.id}/status`, 'alice')
      .send({ version: matter.version, status: 'waiting', reason: 'Ждём документы' })
      .expect(201)
  ).body;
  matter = (
    await api('post', `/matters/${matter.id}/status`, 'alice')
      .send({ version: matter.version, status: 'in_progress' })
      .expect(201)
  ).body;
  assert.equal(matter.waiting_reason, null);
  matter = (
    await api('patch', `/matters/${matter.id}`, 'alice')
      .send({ version: matter.version, due_date: null })
      .expect(200)
  ).body;
  assert.equal(matter.due_date, null);
  assert.equal(matter.description, 'Клиент предоставил договор');
});
test('AI endpoint requires authentication and matter access; missing key is explicit', async () => {
  const old = process.env.AI_API_KEY;
  process.env.AI_API_KEY = '';
  try {
    await request(server).post(`/api/matters/${matter.id}/summary`).expect(401);
    await api('post', `/matters/${matter.id}/summary`, 'stranger').expect(404);
    const response = await api('post', `/matters/${matter.id}/summary`, 'alice').expect(503);
    assert.equal(response.body.message, 'AI_NOT_CONFIGURED');
  } finally {
    if (old === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = old;
  }
});
test('AI generation returns text without writing CRM or exposing a saved-result route', async () => {
  const savedEnv = { ...process.env };
  const provider = createServer(async (req, res) => {
    for await (const _chunk of req) {
      /* consume request */
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { content: 'Суть: получен договор.' } }],
      }),
    );
  });
  await new Promise<void>((ok) => provider.listen(0, '127.0.0.1', ok));
  try {
    process.env.AI_BASE_URL = `http://127.0.0.1:${(provider.address() as { port: number }).port}/v1`;
    process.env.AI_API_KEY = 'test-fixture-only';
    process.env.NODE_ENV = 'test';
    const before = (await api('get', `/matters/${matter.id}`, 'alice').expect(200)).body;
    const generated = (await api('post', `/matters/${matter.id}/summary`, 'alice').expect(200))
      .body;
    assert.equal(generated.summary, 'Суть: получен договор.');
    const after = (await api('get', `/matters/${matter.id}`, 'alice').expect(200)).body;
    assert.deepEqual(after, before);
    await api('get', `/matters/${matter.id}/summary`, 'alice').expect(404);
    assert.equal(
      (await db.query('SELECT count(*) FROM matter_summaries WHERE matter_id=$1', [matter.id]))
        .rows[0].count,
      '0',
    );
  } finally {
    process.env = savedEnv;
    provider.closeAllConnections();
    await new Promise<void>((ok) => provider.close(() => ok()));
  }
});
test('task assignment gives another lawyer read access but not control of matter', async () => {
  task = (
    await api('post', '/tasks', 'alice')
      .send({
        matter_id: matter.id,
        title: 'Запросить документы',
        description: 'Договор и расписка',
        assignee_id: users.bob.id,
        due_at: '2020-01-01T10:00:00Z',
      })
      .expect(201)
  ).body;
  assert.equal(task.description, 'Договор и расписка');
  await api('get', `/matters/${matter.id}`, 'bob').expect(200);
  await api('get', `/clients/${client.id}`, 'bob').expect(200);
  await api('patch', `/matters/${matter.id}`, 'bob')
    .send({ version: matter.version, subject: 'Denied' })
    .expect(403);
  await api('patch', `/clients/${client.id}`, 'bob')
    .send({ version: client.version, note: 'Denied' })
    .expect(403);
  await api('post', '/tasks', 'bob')
    .send({ matter_id: matter.id, title: 'Denied', due_at: '2027-01-01T10:00:00Z' })
    .expect(403);
  await api('post', `/tasks/${task.id}/status`, 'bob')
    .send({ version: task.version, status: 'cancelled' })
    .expect(403);
  await api('get', `/tasks/${task.id}`, 'stranger').expect(404);
  await api('get', `/matters/${matter.id}/history`, 'stranger').expect(404);
});
test('access filters apply to lists, cards and dashboard counts', async () => {
  assert.equal(
    (await api('get', `/tasks?view=overdue&assignee_id=${users.bob.id}`, 'bob')).body.length,
    1,
  );
  assert.equal((await api('get', '/dashboard', 'stranger')).body.overdue_tasks, '0');
  assert.equal((await api('get', '/dashboard', 'bob')).body.overdue_tasks, '1');
  assert.equal((await api('get', `/matters?client_id=${client.id}`, 'stranger')).body.length, 0);
  await api('get', '/matters?view=overdue').expect(200);
  await api('get', '/matters?view=upcoming').expect(200);
  await api('get', '/tasks?view=upcoming').expect(200);
  await api('get', '/clients').expect(200);
});
test('closing a matter with an open task is rejected', async () => {
  await api('post', `/matters/${matter.id}/status`, 'alice')
    .send({ version: matter.version, status: 'closed' })
    .expect(409);
});
test('file validation, ownership and download permissions', async () => {
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF');
  await api('post', '/files', 'bob')
    .attach('file', Buffer.from('not a PDF'), 'fake.pdf')
    .expect(400);
  await api('post', '/files', 'bob').attach('file', Buffer.alloc(1048577), 'large.pdf').expect(413);
  file = (await api('post', '/files', 'bob').attach('file', pdf, 'contract.pdf').expect(201)).body;
  assert.equal(file.mime_type, 'application/pdf');
  await api('get', `/files/${file.id}`, 'bob').expect(404);
  await api('post', `/matters/${matter.id}/comments`, 'alice')
    .send({ file_ids: [file.id] })
    .expect(400);
  await api('post', `/matters/${matter.id}/comments`, 'bob')
    .send({ body: 'Получен договор', file_ids: [file.id] })
    .expect(201);
  await api('post', `/matters/${matter.id}/comments`, 'bob')
    .send({ file_ids: [file.id] })
    .expect(400);
  const download = await api('get', `/files/${file.id}`, 'alice').expect(200);
  assert.match(download.headers['content-disposition'], /^attachment/);
  await api('get', `/files/${file.id}`, 'stranger').expect(404);
  const comments = await api('get', `/matters/${matter.id}/comments`, 'alice').expect(200);
  assert.equal(comments.body[0].attachments[0].id, file.id);
  assert.equal(comments.body[0].attachments[0].storage_key, undefined);
  await api('post', `/matters/${matter.id}/comments`, 'bob').send({ body: '  ' }).expect(400);
});
test('DOCX is detected from its contents and can be attached without comment text', async () => {
  const docx = Buffer.from(
    'UEsDBBQAAAAIAOKChV2sbhJangAAANwAAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbF2PsQ7CMBBDf6XKitqrGBhQ24UdGPiBU3JtI5pLlBwF/p4EpA6Mlu1nubu9A6Xq5RZOvZpFwhEg6ZkcpsYH4uyMPjqULOMEAfUdJ4J92x5AexZiqaUw1NBdVorRGqquGOWMjnoFTx8NGK8fLiebTFPV6Vcry73CEBarUaxnWNn8bdZ+HK2mrV9oIXpNKVme3NJsjkPLu4KHoYPvqeEDUEsDBBQAAAAIAOKChV1M12HDXAAAAGkAAAARAAAAd29yZC9kb2N1bWVudC54bWxFzEEKgCAQQNGrRAdookULMe9iaiU4M+IY1u1z1/Lz4OumPLsbA9XhwUSi2jZetWYFIO4KaGXiHKjbwQVt7VlOaFx8LuyCSKQTEyzzvALaSKPRTe3sXzAa/rn5AFBLAQIUAxQAAAAIAOKChV2sbhJangAAANwAAAATAAAAAAAAAAAAAACAAQAAAABbQ29udGVudF9UeXBlc10ueG1sUEsBAhQDFAAAAAgA4oKFXUzXYcNcAAAAaQAAABEAAAAAAAAAAAAAAIABzwAAAHdvcmQvZG9jdW1lbnQueG1sUEsFBgAAAAACAAIAgAAAAFoBAAAAAA==',
    'base64',
  );
  const result = await api('post', '/files', 'bob')
    .attach('file', docx, 'document.docx')
    .expect(201);
  assert.equal(
    result.body.mime_type,
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  );
  await api('post', `/matters/${matter.id}/comments`, 'bob')
    .send({ file_ids: [result.body.id] })
    .expect(201);
});
test('completion, close, reopen and history preserve the workflow', async () => {
  task = (
    await api('post', `/tasks/${task.id}/status`, 'bob')
      .send({ version: task.version, status: 'done' })
      .expect(201)
  ).body;
  assert.ok(task.completed_at);
  matter = (
    await api('post', `/matters/${matter.id}/status`, 'alice')
      .send({ version: matter.version, status: 'closed' })
      .expect(201)
  ).body;
  assert.ok(matter.closed_at);
  await api('get', `/matters/${matter.id}`, 'bob').expect(200);
  await api('post', '/tasks', 'alice')
    .send({ matter_id: matter.id, title: 'Denied', due_at: '2027-01-01T10:00:00Z' })
    .expect(409);
  await api('post', `/tasks/${task.id}/status`, 'alice')
    .send({ version: task.version, status: 'todo' })
    .expect(409);
  await api('post', `/matters/${matter.id}/status`, 'alice')
    .send({ version: matter.version, status: 'in_progress' })
    .expect(400);
  matter = (
    await api('post', `/matters/${matter.id}/status`, 'alice')
      .send({ version: matter.version, status: 'in_progress', reason: 'Новые документы' })
      .expect(201)
  ).body;
  const events = (await api('get', `/matters/${matter.id}/history`, 'bob')).body;
  assert.ok(events.some((e: any) => e.action === 'status_changed' && e.changes.to === 'closed'));
});
test('concurrent task creation and closing cannot leave an open task in a closed matter', async () => {
  const responses = await Promise.all([
    api('post', `/matters/${matter.id}/status`, 'alice').send({
      version: matter.version,
      status: 'closed',
    }),
    api('post', '/tasks', 'alice').send({
      matter_id: matter.id,
      title: 'Race test',
      due_at: '2027-01-01T10:00:00Z',
    }),
  ]);
  assert.equal(responses.filter((r) => r.status === 201).length, 1);
  assert.equal(responses.filter((r) => r.status === 409).length, 1);
  const invalid = await db.query(`SELECT t.id FROM tasks t JOIN matters m ON m.id=t.matter_id
    WHERE m.status IN ('closed','cancelled') AND t.status IN ('todo','in_progress')`);
  assert.equal(invalid.rowCount, 0);
});
test('optimistic concurrency rejects one of two edits', async () => {
  const current = (await api('get', `/clients/${client.id}`, 'alice')).body;
  const responses = await Promise.all([
    api('patch', `/clients/${client.id}`, 'alice').send({ version: current.version, note: 'One' }),
    api('patch', `/clients/${client.id}`, 'alice').send({ version: current.version, note: 'Two' }),
  ]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const updated = (await api('get', `/clients/${client.id}`, 'alice')).body;
  assert.equal(updated.display_name, current.display_name);
  assert.equal(updated.responsible_id, current.responsible_id);
  await api('patch', `/clients/${client.id}`, 'alice')
    .send({ version: updated.version, display_name: null })
    .expect(400);
});
test('assignment removal revokes access to the matter and attached files', async () => {
  const fresh = (await api('get', `/tasks/${task.id}`)).body;
  const m = (await api('get', `/matters/${matter.id}`)).body;
  if (m.status === 'closed')
    await api('post', `/matters/${matter.id}/status`)
      .send({ version: m.version, status: 'in_progress', reason: 'Test' })
      .expect(201);
  const updated = await api('patch', `/tasks/${task.id}`).send({
    version: fresh.version,
    assignee_id: users.alice.id,
  });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  await api('get', `/matters/${matter.id}`, 'bob').expect(404);
  await api('get', `/files/${file.id}`, 'bob').expect(404);
});
test('deactivation atomically transfers work, revokes sessions and keeps authorship', async () => {
  await api('post', `/employees/${users.alice.id}/deactivate`).send({ version: 1 }).expect(409);
  await api('post', `/employees/${users.alice.id}/deactivate`)
    .send({ version: 1, transfer_to: users.bob.id })
    .expect(201);
  await api('get', '/auth/me', 'alice').expect(401);
  await request(server)
    .post('/api/auth/login')
    .send({ email: 'alice@test.invalid', password })
    .expect(401);
  const card = (await api('get', `/clients/${client.id}`, 'bob')).body;
  assert.equal(card.responsible_id, users.bob.id);
  assert.equal(card.created_by, users.alice.id);
  const open = (
    await db.query(
      "SELECT id FROM tasks WHERE assignee_id=$1 AND status IN ('todo','in_progress')",
      [users.alice.id],
    )
  ).rows;
  assert.equal(open.length, 0);
});
test('session expiry, logout and logout-all invalidate tokens', async () => {
  const login = async () =>
    (
      await request(server)
        .post('/api/auth/login')
        .send({ email: 'stranger@test.invalid', password })
        .expect(200)
    ).body.token;
  const t = await login();
  await db.query(
    "UPDATE sessions SET expires_at=now()-interval '1 second',created_at=now()-interval '1 hour' WHERE token_hash=$1",
    [tokenHash(t)],
  );
  await request(server).get('/api/auth/me').set('Authorization', `Bearer ${t}`).expect(401);
  const t2 = await login();
  await request(server).post('/api/auth/logout').set('Authorization', `Bearer ${t2}`).expect(204);
  await request(server).get('/api/auth/me').set('Authorization', `Bearer ${t2}`).expect(401);
  const t3 = await login();
  await api('post', '/auth/logout-all', 'stranger').expect(204);
  await request(server).get('/api/auth/me').set('Authorization', `Bearer ${t3}`).expect(401);
});
test('login rate limits persist across requests and unknown accounts', async () => {
  process.env.LOGIN_MAX_ATTEMPTS = '2';
  // Очистить только тестовые лимиты перед проверкой отдельного окна.
  await db.query('DELETE FROM login_attempts');
  for (let i = 0; i < 2; i++)
    await request(server)
      .post('/api/auth/login')
      .send({ email: 'unknown@test.invalid', password: 'bad' })
      .expect(401);
  await request(server)
    .post('/api/auth/login')
    .send({ email: 'unknown@test.invalid', password: 'bad' })
    .expect(429);
  process.env.LOGIN_MAX_ATTEMPTS = '100';
});
test('cleanup removes old unattached uploads but preserves attached files', async () => {
  const module = await import('../src/files.js');
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF');
  const old = (await api('post', '/files', 'bob').attach('file', pdf, 'unused.pdf').expect(201))
    .body;
  await db.query("UPDATE files SET created_at=now()-interval '48 hours'");
  const result = await app.get(module.FilesService).cleanup();
  assert.equal(result.deleted, 1);
  assert.equal((await db.query('SELECT id FROM files WHERE id=$1', [old.id])).rowCount, 0);
  assert.equal((await db.query('SELECT id FROM files WHERE id=$1', [file.id])).rowCount, 1);
});
test('foreign keys and timestamp/status constraints enforce data integrity', async () => {
  await assert.rejects(
    db.query("UPDATE tasks SET status='done',completed_at=NULL WHERE id=$1", [task.id]),
    { code: '23514' },
  );
  await assert.rejects(
    db.query("UPDATE matters SET status='waiting',waiting_reason=NULL WHERE id=$1", [matter.id]),
    { code: '23514' },
  );
  await assert.rejects(
    db.query('UPDATE tasks SET matter_id=$1 WHERE id=$2', [randomUUID(), task.id]),
    { code: '23503' },
  );
  await assert.rejects(
    db.query("UPDATE matters SET status='closed',closed_at=NULL WHERE id=$1", [matter.id]),
    { code: '23514' },
  );
});
test('migration runner rejects a modified checksum and rolls back', async () => {
  const original = (
    await db.query('SELECT checksum FROM schema_migrations WHERE name=$1', ['001_initial.sql'])
  ).rows[0].checksum;
  await db.query("UPDATE schema_migrations SET checksum='invalid' WHERE name='001_initial.sql'");
  try {
    await assert.rejects(migrate(process.env.DATABASE_URL!), /checksum changed/);
  } finally {
    await db.query("UPDATE schema_migrations SET checksum=$1 WHERE name='001_initial.sql'", [
      original,
    ]);
  }
  await migrate(process.env.DATABASE_URL!);
});
test('employee credential and role changes revoke old sessions', async () => {
  const login = await request(server)
    .post('/api/auth/login')
    .send({ email: 'new@test.invalid', password })
    .expect(200);
  const old = (await api('get', `/employees/${login.body.user.id}`)).body;
  await api('patch', `/employees/${old.id}`, 'manager')
    .send({ version: old.version, role: 'manager' })
    .expect(403);
  const nextPassword = 'Changed-integration-password-2026';
  const updated = await api('patch', `/employees/${old.id}`)
    .send({
      version: old.version,
      email: 'changed@test.invalid',
      role: 'manager',
      password: nextPassword,
    })
    .expect(200);
  assert.equal(updated.body.full_name, old.full_name);
  await request(server)
    .get('/api/auth/me')
    .set('Authorization', `Bearer ${login.body.token}`)
    .expect(401);
  await request(server)
    .post('/api/auth/login')
    .send({ email: 'changed@test.invalid', password })
    .expect(401);
  const renewed = await request(server)
    .post('/api/auth/login')
    .send({ email: 'changed@test.invalid', password: nextPassword })
    .expect(200);
  assert.equal(renewed.body.user.role, 'manager');
  const history = await db.query(
    "SELECT changes FROM activity_events WHERE entity_id=$1 AND action='updated'",
    [old.id],
  );
  assert.ok(history.rows[0].changes.password_changed);
  assert.ok(!JSON.stringify(history.rows).includes(nextPassword));
});
test('manager can transfer a matter; cancellation and reopening respect assignee permissions', async () => {
  const c = (
    await api('post', '/clients', 'manager')
      .send({ type: 'legal_entity', display_name: 'Lifecycle fixture' })
      .expect(201)
  ).body;
  let m = (
    await api('post', '/matters', 'manager')
      .send({ client_id: c.id, subject: 'Lifecycle', description: 'Fixture' })
      .expect(201)
  ).body;
  m = (
    await api('patch', `/matters/${m.id}`, 'manager')
      .send({ version: m.version, responsible_id: users.bob.id })
      .expect(200)
  ).body;
  await api('get', `/matters/${m.id}`, 'bob').expect(200);
  const token = (
    await request(server)
      .post('/api/auth/login')
      .send({ email: 'stranger@test.invalid', password })
      .expect(200)
  ).body.token;
  users.stranger.token = token;
  let t = (
    await api('post', '/tasks', 'bob')
      .send({
        matter_id: m.id,
        title: 'Lifecycle task',
        assignee_id: users.stranger.id,
        due_at: new Date(Date.now() + 86400000).toISOString(),
      })
      .expect(201)
  ).body;
  assert.ok(
    (await api('get', `/tasks?view=upcoming&matter_id=${m.id}`, 'stranger')).body.some(
      (item: any) => item.id === t.id,
    ),
  );
  t = (
    await api('post', `/tasks/${t.id}/status`, 'stranger')
      .send({ version: t.version, status: 'in_progress' })
      .expect(201)
  ).body;
  t = (
    await api('post', `/tasks/${t.id}/status`, 'bob')
      .send({ version: t.version, status: 'cancelled' })
      .expect(201)
  ).body;
  await api('post', `/tasks/${t.id}/status`, 'stranger')
    .send({ version: t.version, status: 'todo' })
    .expect(403);
  t = (
    await api('post', `/tasks/${t.id}/status`, 'bob')
      .send({ version: t.version, status: 'todo' })
      .expect(201)
  ).body;
  await api('post', `/tasks/${t.id}/status`, 'stranger')
    .send({ version: t.version, status: 'done' })
    .expect(201);
  assert.equal((await api('get', `/tasks?view=current&matter_id=${m.id}`, 'bob')).body.length, 0);
});
test('closed matter of an inactive employee can be reassigned and reopened', async () => {
  const employee = (
    await api('post', '/employees')
      .send({ full_name: 'Retired', email: 'retired@test.invalid', password, role: 'lawyer' })
      .expect(201)
  ).body;
  const c = (
    await api('post', '/clients')
      .send({ type: 'individual', display_name: 'Reopen fixture' })
      .expect(201)
  ).body;
  let m = (
    await api('post', '/matters')
      .send({
        client_id: c.id,
        subject: 'Reopen',
        description: 'Fixture',
        responsible_id: employee.id,
      })
      .expect(201)
  ).body;
  m = (
    await api('post', `/matters/${m.id}/status`)
      .send({ version: m.version, status: 'in_progress' })
      .expect(201)
  ).body;
  m = (
    await api('post', `/matters/${m.id}/status`)
      .send({ version: m.version, status: 'closed' })
      .expect(201)
  ).body;
  await api('post', `/employees/${employee.id}/deactivate`)
    .send({ version: employee.version })
    .expect(201);
  await api('patch', `/matters/${m.id}`)
    .send({ version: m.version, responsible_id: users.manager.id, subject: 'Blocked' })
    .expect(409);
  m = (
    await api('patch', `/matters/${m.id}`)
      .send({ version: m.version, responsible_id: users.manager.id })
      .expect(200)
  ).body;
  m = (
    await api('post', `/matters/${m.id}/status`, 'manager')
      .send({ version: m.version, status: 'in_progress', reason: 'Возобновление после передачи' })
      .expect(201)
  ).body;
  assert.equal(m.closed_at, null);
});
test('client fields and contacts save atomically and list returns contact data', async () => {
  const created = await api('post', '/clients')
    .send({
      type: 'individual',
      display_name: 'Atomic contacts fixture',
      note: 'Original note',
      contacts: [{ kind: 'phone', value: '+7 999 111-22-33', is_primary: true }],
    })
    .expect(201);
  assert.equal(created.body.contacts.length, 1);
  const id = created.body.id;
  await api('patch', `/clients/${id}`)
    .send({
      version: created.body.version,
      note: 'Must roll back',
      contacts: [{ kind: 'email', value: 'invalid email' }],
    })
    .expect(400);
  const card = (await api('get', `/clients/${id}`)).body;
  assert.equal(card.note, 'Original note');
  assert.equal(card.version, created.body.version);
  assert.equal(card.contacts.length, 1);
  const list = (await api('get', '/clients?q=Atomic')).body;
  assert.equal(list[0].contacts[0].value, '+7 999 111-22-33');
});
