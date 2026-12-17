import crypto from 'crypto';
import express, { Request, Response } from 'express';
import { Router } from './router.js';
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
  });
});

// GitHub webhook endpoint
app.post('/webhooks/github', async (req: Request, res: Response) => {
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
    const result = await router.route(payload, event, raw, signature!, delivery);

    res.json({
      success: true,
      routed: result.routed,
      target: result.target?.name || null,
      repo: result.repo,
      event: result.event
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
