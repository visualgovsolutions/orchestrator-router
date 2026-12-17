import crypto from 'crypto';
import express, { Request, Response } from 'express';
import { Router } from './router.js';
import { Forwarder } from './forwarder.js';
import { normalizeForCoalescing } from './payload-normalizer.js';
import { Logger } from './logger.js';
import { WebhookPayload } from './types.js';

const app = express();
const PORT = Number(process.env.PORT || 3000);
const CONFIG_PATH = process.env.ROUTING_CONFIG || 'routing-config.yaml';
const WEBHOOK_SECRET = process.env.GITHUB_WEBHOOK_SECRET || '';

// Capture the raw request body so the GitHub HMAC is checked against the exact bytes.
app.use(express.json({
  limit: '5mb',
  verify: (req: Request, _res, buf: Buffer) => {
    (req as Request & { rawBody?: Buffer }).rawBody = buf;
  }
}));

const router = new Router(CONFIG_PATH);
const forwarder = new Forwarder({
  maxAttempts: Number(process.env.FORWARD_MAX_ATTEMPTS || 3),
  timeoutMs: Number(process.env.FORWARD_TIMEOUT_MS || 10000),
  backoffMs: Number(process.env.FORWARD_BACKOFF_MS || 500),
  dlqPath: process.env.DLQ_PATH || '/var/lib/orchestrator-router/dlq.jsonl',
});

function verifyGitHubSignature(raw: Buffer, header: string | undefined, secret: string): boolean {
  if (!secret || !header || !header.startsWith('sha256=')) return false;
  const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const given = header.slice('sha256='.length);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(given, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Health check
app.get('/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    targets: router.targetCount(),
    repos: router.repoCount(),
    signature_verification: Boolean(WEBHOOK_SECRET),
    pending: forwarder.stats().inflight,
    dlq: forwarder.stats().dlq,
  });
});

// GitHub webhook endpoint
app.post('/webhooks/github', (req: Request, res: Response) => {
  try {
    const raw = (req as Request & { rawBody?: Buffer }).rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    const signature = req.header('X-Hub-Signature-256');
    if (!verifyGitHubSignature(raw, signature, WEBHOOK_SECRET)) {
      Logger.warn('Rejected webhook: invalid or missing signature', { repo: req.body?.repository?.full_name });
      return res.status(401).json({ error: 'Invalid signature' });
    }

    const payload: WebhookPayload = req.body;

    if (!payload?.repository?.full_name) {
      Logger.warn('Invalid webhook payload');
      return res.status(400).json({ error: 'Invalid payload' });
    }

    const event = req.header('X-GitHub-Event') || 'unknown';
    const delivery = req.header('X-GitHub-Delivery') || undefined;
    const { repo, target } = router.resolve(payload);

    if (!target) {
      return res.status(200).json({ success: true, routed: false, repo, event });
    }

    const url = `${target.url}${target.path || '/webhooks/github'}`;

    // Stock Hermes coalesces on `issue.number`; PR/review payloads carry the number at
    // pull_request.number, so fill `issue.number` in and re-sign the body with the same
    // shared secret — keeps Hermes core unpatched (backend updates cannot drop this).
    const normalized = normalizeForCoalescing(raw, payload, WEBHOOK_SECRET);
    const forwardBody = normalized ? normalized.rawBody : raw;
    const forwardSignature = normalized ? normalized.signature : signature!;
    if (normalized) {
      Logger.info('Normalized payload for coalescing', { repo, event });
    }

    // Ack GitHub immediately (it times out a delivery after ~10s); retry the
    // forward in the background with backoff, and dead-letter what still fails
    // rather than returning 500 to GitHub.
    res.status(202).json({
      success: true,
      accepted: true,
      routed: true,
      target: target.name,
      repo,
      event,
    });

    void forwarder
      .forward({
        url,
        rawBody: forwardBody,
        event,
        signature: forwardSignature,
        delivery,
        repo,
        targetName: target.name,
      })
      .catch((error) => {
        Logger.error('Forwarder crashed', error);
      });
  } catch (error) {
    Logger.error('Webhook handling failed', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Start server
if (!WEBHOOK_SECRET) {
  Logger.error('GITHUB_WEBHOOK_SECRET is not set; refusing to start');
  process.exit(1);
}

app.listen(PORT, '127.0.0.1', () => {
  Logger.info('Orchestrator router started', { port: PORT, config: CONFIG_PATH });
});

// Graceful shutdown
process.on('SIGTERM', () => {
  Logger.info('SIGTERM received, shutting down');
  process.exit(0);
});

process.on('SIGINT', () => {
  Logger.info('SIGINT received, shutting down');
  process.exit(0);
});
