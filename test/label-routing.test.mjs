import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { Router } = await import('../dist/router.js');

const REPO = { full_name: 'visualgovsolutions/orchestrator-router' };

function makeRouter() {
  const dir = mkdtempSync(join(tmpdir(), 'route-'));
  const file = join(dir, 'routing.yaml');
  writeFileSync(file, `hermes:
  orchestrator:
    name: "Orchestrator"
    url: "http://127.0.0.1:8644/p/orchestrator"
    path: "/webhooks/github-issues"
    repos: [visualgovsolutions/orchestrator-router]
  frontend-developer:
    name: "Frontend Developer"
    url: "http://127.0.0.1:8644/p/frontend-developer"
    path: "/webhooks/github-frontend"
    repos: [visualgovsolutions/orchestrator-router]
    labels: [frontend]
  research:
    name: "Research"
    url: "http://127.0.0.1:8644/p/research"
    path: "/webhooks/github-research"
    repos: [visualgovsolutions/orchestrator-router]
    labels: [research]
  devops-engineer:
    name: "DevOps Engineer"
    url: "http://127.0.0.1:8644/p/devops-engineer"
    path: "/webhooks/github-devops"
    repos: [visualgovsolutions/orchestrator-router]
    labels: [devops, dns]
`);
  const r = new Router(file);
  return { r, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const issue = (labels = []) => ({
  action: 'opened',
  issue: { number: 1, title: 't', labels: labels.map((name) => ({ name })) },
  repository: REPO,
});

test('frontend label routes to frontend-developer', () => {
  const { r, cleanup } = makeRouter();
  try {
    const out = r.resolve(issue(['frontend']));
    assert.equal(out.target.name, 'Frontend Developer');
    assert.equal(out.matchedLabel, 'frontend');
  } finally { cleanup(); }
});

test('research label routes to research', () => {
  const { r, cleanup } = makeRouter();
  try {
    assert.equal(r.resolve(issue(['research'])).target.name, 'Research');
  } finally { cleanup(); }
});

test('devops and dns labels route to devops-engineer', () => {
  const { r, cleanup } = makeRouter();
  try {
    assert.equal(r.resolve(issue(['devops'])).target.name, 'DevOps Engineer');
    assert.equal(r.resolve(issue(['dns'])).target.name, 'DevOps Engineer');
  } finally { cleanup(); }
});

test('no label routes to the default (orchestrator)', () => {
  const { r, cleanup } = makeRouter();
  try {
    const out = r.resolve(issue([]));
    assert.equal(out.target.name, 'Orchestrator');
    assert.equal(out.matchedLabel, undefined);
  } finally { cleanup(); }
});

test('label with no specialist falls back to orchestrator', () => {
  const { r, cleanup } = makeRouter();
  try {
    assert.equal(r.resolve(issue(['urgent'])).target.name, 'Orchestrator');
    assert.equal(r.resolve(issue(['documentation'])).target.name, 'Orchestrator');
  } finally { cleanup(); }
});

test('labeled event with label field (issue.labels empty) still routes', () => {
  const { r, cleanup } = makeRouter();
  try {
    const payload = {
      action: 'labeled',
      issue: { number: 2, title: 't', labels: [] },
      label: { name: 'frontend' },
      repository: REPO,
    };
    assert.equal(r.resolve(payload).target.name, 'Frontend Developer');
  } finally { cleanup(); }
});

test('pull_request labels route too', () => {
  const { r, cleanup } = makeRouter();
  try {
    const payload = {
      action: 'opened',
      pull_request: { number: 3, title: 't', labels: [{ name: 'frontend' }] },
      repository: REPO,
    };
    assert.equal(r.resolve(payload).target.name, 'Frontend Developer');
  } finally { cleanup(); }
});

test('unlisted repo is not routed', () => {
  const { r, cleanup } = makeRouter();
  try {
    const out = r.resolve({ action: 'opened', issue: { number: 1, title: 't' }, repository: { full_name: 'other/repo' } });
    assert.equal(out.target, undefined);
  } finally { cleanup(); }
});
