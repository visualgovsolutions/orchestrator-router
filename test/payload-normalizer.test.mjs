import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const { normalizeForCoalescing } = await import('../dist/payload-normalizer.js');

const SECRET = 'test-secret';
const REPO = { full_name: 'visualgovsolutions/orchestrator-router', name: 'orchestrator-router', owner: { login: 'visualgovsolutions' } };

test('adds issue.number to pull_request payloads and re-signs', () => {
  const payload = { action: 'opened', number: 26, pull_request: { number: 26, title: 't' }, repository: REPO };
  const raw = Buffer.from(JSON.stringify(payload));
  const out = normalizeForCoalescing(raw, payload, SECRET);
  assert.ok(out);
  const parsed = JSON.parse(out.rawBody.toString());
  assert.equal(parsed.issue.number, 26);
  assert.equal(parsed.pull_request.number, 26);
  const expected = 'sha256=' + crypto.createHmac('sha256', SECRET).update(out.rawBody).digest('hex');
  assert.equal(out.signature, expected);
});

test('adds issue.number to pull_request_review payloads (from pull_request.number)', () => {
  const payload = { action: 'submitted', review: { state: 'commented' }, pull_request: { number: 26, title: 't' }, repository: REPO };
  const raw = Buffer.from(JSON.stringify(payload));
  const out = normalizeForCoalescing(raw, payload, SECRET);
  assert.ok(out);
  assert.equal(JSON.parse(out.rawBody.toString()).issue.number, 26);
});

test('leaves issue payloads untouched', () => {
  const payload = { action: 'opened', issue: { number: 12, title: 't' }, repository: REPO };
  const raw = Buffer.from(JSON.stringify(payload));
  assert.equal(normalizeForCoalescing(raw, payload, SECRET), null);
});

test('leave issue_comment payloads untouched', () => {
  const payload = { action: 'created', issue: { number: 13, title: 't' }, comment: { body: 'x' }, repository: REPO };
  const raw = Buffer.from(JSON.stringify(payload));
  assert.equal(normalizeForCoalescing(raw, payload, SECRET), null);
});

test('returns null when the payload has no number at all', () => {
  const payload = { action: 'created', repository: REPO };
  const raw = Buffer.from(JSON.stringify(payload));
  assert.equal(normalizeForCoalescing(raw, payload, SECRET), null);
});
