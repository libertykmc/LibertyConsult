import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { AiService } from '../src/ai';
import { NotFoundException } from '@nestjs/common';
import type { CrmService } from '../src/crm.service';
import type { Actor } from '../src/common';

const actor = { id: 'employee', session_id: 'session', role: 'lawyer' } as Actor;
test('AI summaries: provider contract, scope, errors, limits and revoked access', async () => {
  const saved = { ...process.env };
  let mode = 'ok',
    calls = 0,
    allowed = true,
    live = true,
    comments = 'Получены документы';
  let payload: any;
  const server = createServer(async (req, res) => {
    calls++;
    assert.equal(req.url, '/v1/chat/completions');
    assert.equal(req.headers.authorization, 'Bearer fixture-only-key');
    let body = '';
    for await (const chunk of req) body += chunk;
    payload = JSON.parse(body);
    if (mode === 'timeout') return;
    if (mode === 'error') {
      res.writeHead(401);
      res.end('secret provider detail');
      return;
    }
    if (mode === 'revoked') allowed = false;
    if (mode === 'logout') live = false;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        choices: [
          {
            finish_reason: mode === 'truncated' ? 'length' : 'stop',
            message: {
              content: mode === 'empty' ? '' : 'Суть вопроса: проверка документов. Открыта задача.',
            },
          },
        ],
      }),
    );
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const port = (server.address() as { port: number }).port;
  const crm = {
    db: {
      pool: {},
      query: async (sql: string, values: unknown[]) => {
        assert.equal(values[0], sql.includes('JOIN sessions') ? actor.id : 'matter');
        if (sql.includes('JOIN sessions')) return { rows: live ? [{ role: 'lawyer' }] : [] };
        if (sql.includes('FROM comments'))
          return { rows: [{ body: comments, created_at: '2026-12-12' }] };
        return { rows: [{ title: 'Проверить договор', status: 'todo', due_at: '2026-12-20' }] };
      },
    },
    matter: async () => {
      if (!allowed) throw new NotFoundException();
      return {
        subject: 'Договор',
        description: 'Проверка',
        status: 'in_progress',
        client_id: 'PRIVATE_CLIENT_ID',
      };
    },
  } as unknown as CrmService;
  const fresh = () => new AiService(crm);
  const fails = (code: number) => (error: any) => error.getStatus?.() === code;
  try {
    process.env.AI_BASE_URL = `http://127.0.0.1:${port}/v1`;
    process.env.AI_API_KEY = '';
    process.env.AI_TIMEOUT_MS = '100';
    process.env.NODE_ENV = 'test';
    await assert.rejects(fresh().summary(actor, 'matter'), fails(503));
    assert.equal(calls, 0);
    process.env.AI_API_KEY = 'fixture-only-key';
    allowed = false;
    await assert.rejects(fresh().summary(actor, 'matter'), fails(404));
    assert.equal(calls, 0);
    allowed = true;
    const service = fresh();
    const result = await service.summary(actor, 'matter');
    assert.match(result.summary, /Открыта задача/);
    assert.equal(payload.model, process.env.AI_MODEL || 'anthropic/claude-haiku-5.5');
    assert.equal(payload.stream, false);
    assert.equal(payload.max_tokens, 1200);
    assert.match(payload.messages[1].content, /Получены документы/);
    assert.ok(!payload.messages[1].content.includes('PRIVATE_CLIENT_ID'));
    await assert.rejects(service.summary(actor, 'matter'), fails(429));
    comments = 'x'.repeat(25000);
    await assert.rejects(fresh().summary(actor, 'matter'), fails(413));
    comments = 'Получены документы';
    for (const [value, code] of [
      ['error', 502],
      ['empty', 502],
      ['truncated', 502],
      ['timeout', 504],
      ['revoked', 404],
      ['logout', 401],
    ] as const) {
      mode = value;
      allowed = true;
      live = true;
      await assert.rejects(fresh().summary(actor, 'matter'), fails(code));
    }
  } finally {
    process.env = saved;
    server.closeAllConnections();
    await new Promise<void>((ok) => server.close(() => ok()));
  }
});
