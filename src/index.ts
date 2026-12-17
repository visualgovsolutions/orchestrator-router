import express from 'express';
import { Router } from './router.js';
import { Logger } from './logger.js';
import { WebhookPayload } from './types.js';

const app = express();
const PORT = process.env.PORT || 3000;
const CONFIG_PATH = process.env.ROUTING_CONFIG || 'routing-config.yaml';

app.use(express.json());

const router = new Router(CONFIG_PATH);

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// GitHub webhook endpoint
app.post('/webhooks/github', async (req, res) => {
  try {
    const payload: WebhookPayload = req.body;
    
    if (!payload.repository?.full_name) {
      Logger.warn('Invalid webhook payload', { payload });
      return res.status(400).json({ error: 'Invalid payload' });
    }
    
    const result = await router.route(payload);
    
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
app.listen(PORT, () => {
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
