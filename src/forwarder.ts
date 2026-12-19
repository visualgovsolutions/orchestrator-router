import axios from 'axios';
import { appendFileSync, mkdirSync } from 'fs';
import { dirname } from 'path';
import { Logger } from './logger.js';

export interface ForwardRequest {
  url: string;
  rawBody: Buffer;
  event: string;
  signature?: string;
  delivery?: string;
  repo: string;
  targetName: string;
}

export interface ForwardResult {
  delivered: boolean;
  attempts: number;
}

export interface ForwarderOptions {
  /** Total attempts per delivery (default 3). */
  maxAttempts?: number;
  /** Per-attempt HTTP timeout in ms (default 10000). */
  timeoutMs?: number;
  /** Base backoff in ms; attempt n waits base * 2^(n-1) (default 500). */
  backoffMs?: number;
  /** Path of the JSON-lines dead-letter file (default /var/lib/orchestrator-router/dlq.jsonl). */
  dlqPath?: string;
  /** Injectable sleep for tests. */
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function errorMessage(err: unknown): string {
  if (axios.isAxiosError(err)) {
    if (err.response) return `HTTP ${err.response.status}`;
    return err.code ? `${err.code}: ${err.message}` : err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

/**
 * Forwards verified GitHub webhook deliveries to the Hermes webhook listener.
 *
 * GitHub expects the router to ack within ~10s and will treat a 5xx/timeout as a
 * failed delivery. To avoid returning 500 and relying on GitHub-side retries, the
 * router acks immediately and this class retries in the background with exponential
 * backoff. Deliveries that still fail are appended to a JSON-lines dead-letter file
 * (raw body base64-encoded for replay).
 */
export class Forwarder {
  private maxAttempts: number;
  private timeoutMs: number;
  private backoffMs: number;
  private dlqPath: string;
  private sleep: (ms: number) => Promise<void>;
  private inflight = 0;
  private dlqCount = 0;

  constructor(options: ForwarderOptions = {}) {
    this.maxAttempts = Math.max(1, options.maxAttempts ?? 3);
    this.timeoutMs = Math.max(100, options.timeoutMs ?? 10000);
    this.backoffMs = Math.max(0, options.backoffMs ?? 500);
    this.dlqPath = options.dlqPath ?? '/var/lib/orchestrator-router/dlq.jsonl';
    this.sleep = options.sleep ?? defaultSleep;
  }

  stats(): { inflight: number; dlq: number } {
    return { inflight: this.inflight, dlq: this.dlqCount };
  }

  async forward(req: ForwardRequest): Promise<ForwardResult> {
    this.inflight += 1;
    try {
      for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
        try {
          const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            'X-Forwarded-From': 'orchestrator-router',
            'X-GitHub-Event': req.event,
          };
          if (req.signature) headers['X-Hub-Signature-256'] = req.signature;
          if (req.delivery) headers['X-GitHub-Delivery'] = req.delivery;

          await axios.post(req.url, req.rawBody, { timeout: this.timeoutMs, headers });
          Logger.info('Webhook forwarded', {
            repo: req.repo,
            target: req.targetName,
            event: req.event,
            attempt,
          });
          return { delivered: true, attempts: attempt };
        } catch (err) {
          const isLast = attempt >= this.maxAttempts;
          Logger.warn('Forward attempt failed', {
            repo: req.repo,
            target: req.targetName,
            event: req.event,
            delivery: req.delivery,
            attempt,
            maxAttempts: this.maxAttempts,
            error: errorMessage(err),
            willRetry: !isLast,
          });
          if (isLast) {
            this.deadLetter(req, errorMessage(err));
          } else if (this.backoffMs > 0) {
            await this.sleep(this.backoffMs * 2 ** (attempt - 1));
          }
        }
      }
      return { delivered: false, attempts: this.maxAttempts };
    } finally {
      this.inflight -= 1;
    }
  }

  private deadLetter(req: ForwardRequest, error: string): void {
    const entry = {
      timestamp: new Date().toISOString(),
      delivery: req.delivery ?? null,
      repo: req.repo,
      event: req.event,
      target: req.targetName,
      url: req.url,
      attempts: this.maxAttempts,
      error,
      body_base64: req.rawBody.toString('base64'),
    };
    try {
      mkdirSync(dirname(this.dlqPath), { recursive: true });
      appendFileSync(this.dlqPath, JSON.stringify(entry) + '\n');
      this.dlqCount += 1;
      Logger.error('Webhook dead-lettered', {
        repo: req.repo,
        event: req.event,
        delivery: req.delivery,
        attempts: this.maxAttempts,
        error,
        dlq: this.dlqPath,
      });
    } catch (writeErr) {
      Logger.error('Failed to write dead-letter entry', {
        error: errorMessage(writeErr),
        dlq: this.dlqPath,
      });
    }
  }
}
