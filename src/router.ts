import { readFileSync } from 'fs';
import { load } from 'js-yaml';
import axios from 'axios';
import { RoutingConfig, HermesTarget, WebhookPayload, RoutingResult } from './types.js';
import { Logger } from './logger.js';

export class Router {
  private config: RoutingConfig;
  private repoToHermes: Map<string, HermesTarget>;

  constructor(configPath: string = 'routing-config.yaml') {
    const configContent = readFileSync(configPath, 'utf-8');
    this.config = load(configContent) as RoutingConfig;
    this.repoToHermes = this.buildRoutingTable();

    Logger.info('Router initialized', {
      hermesCount: Object.keys(this.config.hermes).length,
      repoCount: this.repoToHermes.size
    });
  }

  targetCount(): number {
    return Object.keys(this.config.hermes).length;
  }

  repoCount(): number {
    return this.repoToHermes.size;
  }

  private buildRoutingTable(): Map<string, HermesTarget> {
    const table = new Map<string, HermesTarget>();

    for (const [hermesId, hermes] of Object.entries(this.config.hermes)) {
      for (const repo of hermes.repos) {
        if (table.has(repo)) {
          Logger.warn('Duplicate repo in routing config', { repo, hermes: hermes.name });
        }
        table.set(repo, hermes);
      }
    }

    return table;
  }

  async route(
    payload: WebhookPayload,
    event: string = this.detectEvent(payload),
    rawBody: Buffer = Buffer.from(JSON.stringify(payload)),
    signature?: string,
    delivery?: string,
  ): Promise<RoutingResult> {
    const repo = payload.repository.full_name;

    Logger.debug('Routing webhook', { repo, event });

    // A "*" entry in repos is a catch-all for any repo not mapped explicitly.
    const target = this.repoToHermes.get(repo) ?? this.repoToHermes.get('*');

    if (!target) {
      Logger.warn('Unassigned repo', { repo });
      return { routed: false, repo, event };
    }

    try {
      await this.forwardToHermes(target, rawBody, event, signature, delivery);
      Logger.info('Webhook routed', { repo, target: target.name, event });
      return { routed: true, target, repo, event };
    } catch (error) {
      Logger.error('Failed to forward webhook', { repo, target: target.name, error });
      throw error;
    }
  }

  private async forwardToHermes(
    target: HermesTarget,
    rawBody: Buffer,
    event: string,
    signature?: string,
    delivery?: string,
  ): Promise<void> {
    const targetPath = target.path || '/webhooks/github';
    const url = `${target.url}${targetPath}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Forwarded-From': 'orchestrator-router',
      'X-GitHub-Event': event,
    };
    if (signature) headers['X-Hub-Signature-256'] = signature;
    if (delivery) headers['X-GitHub-Delivery'] = delivery;

    // Forward the exact raw bytes and the original signature: Hermes re-verifies
    // the same HMAC with the shared secret.
    await axios.post(url, rawBody, {
      timeout: 10000,
      headers,
    });
  }

  private detectEvent(payload: WebhookPayload): string {
    if (payload.issue) return 'issue';
    if (payload.pull_request) return 'pull_request';
    if (payload.comment) return 'comment';
    return 'unknown';
  }
}
