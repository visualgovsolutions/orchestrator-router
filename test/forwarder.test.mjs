import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { Forwarder } = await import('../dist/forwarder.js');

function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/hook` });
    });
  });
}

const req = (url, body = '{"x":1}') => ({
  url,
  rawBody: Buffer.from(body),
  event: 'issues',
  signature: 'sha256=deadbeef',
  delivery: 'delivery-123',
  repo: 'visualgovsolutions/orchestrator-router',
  targetName: 'Orchestrator (test)',
});

test('retries transient failures then delivers', async () => {
  let calls = 0;
  const { server, url } = await startServer((_req, res) => {
    calls += 1;
    res.statusCode = calls < 3 ? 500 : 200;
    res.end('{}');
  });
  try {
    const f = new Forwarder({ maxAttempts: 3, backoffMs: 5, timeoutMs: 1000, dlqPath: '/tmp/should-not-exist.jsonl' });
    const r = await f.forward(req(url));
    assert.deepEqual(r, { delivered: true, attempts: 3 });
    assert.equal(calls, 3);
    assert.equal(f.stats().dlq, 0);
  } finally {
    server.close();
  }
});

test('delivers on first attempt without retry', async () => {
  let calls = 0;
  const { server, url } = await startServer((_req, res) => {
    calls += 1;
    res.statusCode = 200;
    res.end('ok');
  });
  try {
    const f = new Forwarder({ maxAttempts: 3, backoffMs: 5, timeoutMs: 1000, dlqPath: '/tmp/should-not-exist.jsonl' });
    const r = await f.forward(req(url));
    assert.deepEqual(r, { delivered: true, attempts: 1 });
    assert.equal(calls, 1);
  } finally {
    server.close();
  }
});

test('dead-letters after exhausting attempts', async () => {
  let calls = 0;
  const { server, url } = await startServer((_req, res) => {
    calls += 1;
    res.statusCode = 500;
    res.end('boom');
  });
  const dir = mkdtempSync(join(tmpdir(), 'dlq-'));
  const dlqPath = join(dir, 'dlq.jsonl');
  try {
    const f = new Forwarder({ maxAttempts: 2, backoffMs: 1, timeoutMs: 1000, dlqPath });
    const r = await f.forward(req(url, '{"hello":"world"}'));
    assert.deepEqual(r, { delivered: false, attempts: 2 });
    assert.equal(calls, 2);
    assert.equal(f.stats().dlq, 1);
    assert.ok(existsSync(dlqPath));
    const lines = readFileSync(dlqPath, 'utf8').trim().split('\n');
    assert.equal(lines.length, 1);
    const entry = JSON.parse(lines[0]);
    assert.equal(entry.repo, 'visualgovsolutions/orchestrator-router');
    assert.equal(entry.event, 'issues');
    assert.equal(entry.delivery, 'delivery-123');
    assert.equal(entry.attempts, 2);
    assert.match(entry.error, /HTTP 500/);
    assert.equal(Buffer.from(entry.body_base64, 'base64').toString(), '{"hello":"world"}');
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
