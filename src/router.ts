import { readFileSync } from 'fs';
import { load } from 'js-yaml';
import { RoutingConfig, HermesTarget, WebhookPayload } from './types.js';
import { Logger } from './logger.js';

export interface RouteLookup {
  repo: string;
  target?: HermesTarget;
}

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

  /**
   * Resolve which Hermes target owns this payload's repo. Does not perform any
   * network I/O; forwarding is done by the Forwarder (async, retried, DLQ'd).
   */
  resolve(payload: WebhookPayload): RouteLookup {
    const repo = payload.repository?.full_name ?? '';
    Logger.debug('Routing webhook', { repo });

    // A "*" entry in repos is a catch-all for any repo not mapped explicitly.
    const target = this.repoToHermes.get(repo) ?? this.repoToHermes.get('*');
    if (!target) {
      Logger.warn('Unassigned repo', { repo });
    }
    return { repo, target };
  }
}
