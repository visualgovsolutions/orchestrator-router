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

  async route(payload: WebhookPayload): Promise<RoutingResult> {
    const repo = payload.repository.full_name;
    const event = this.detectEvent(payload);
    
    Logger.debug('Routing webhook', { repo, event });
    
    const target = this.repoToHermes.get(repo);
    
    if (!target) {
      Logger.warn('Unassigned repo', { repo });
      return { routed: false, repo, event };
    }
    
    try {
      await this.forwardToHermes(target, payload);
      Logger.info('Webhook routed', { repo, target: target.name, event });
      return { routed: true, target, repo, event };
    } catch (error) {
      Logger.error('Failed to forward webhook', { repo, target: target.name, error });
      throw error;
    }
  }

  private async forwardToHermes(target: HermesTarget, payload: WebhookPayload): Promise<void> {
    const url = `${target.url}/webhooks/github`;
    
    await axios.post(url, payload, {
      timeout: 10000,
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-From': 'orchestrator-router'
      }
    });
  }

  private detectEvent(payload: WebhookPayload): string {
    if (payload.issue) return 'issue';
    if (payload.pull_request) return 'pull_request';
    if (payload.comment) return 'comment';
    return 'unknown';
  }
}
