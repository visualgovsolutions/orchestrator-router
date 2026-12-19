import { readFileSync } from 'fs';
import { load } from 'js-yaml';
import { RoutingConfig, HermesTarget, WebhookPayload } from './types.js';
import { Logger } from './logger.js';

export interface RouteLookup {
  repo: string;
  target?: HermesTarget;
  matchedLabel?: string;
}

interface Candidate {
  id: string;
  target: HermesTarget;
}

/** Labels carried by the payload: issue/PR labels plus the `label` of a `labeled` event. */
export function payloadLabels(payload: WebhookPayload): string[] {
  const out = new Set<string>();
  const issue = (payload as { issue?: { labels?: Array<{ name?: string } | string> } }).issue;
  const pr = (payload as { pull_request?: { labels?: Array<{ name?: string } | string> } }).pull_request;
  for (const source of [issue?.labels, pr?.labels]) {
    if (!Array.isArray(source)) continue;
    for (const l of source) {
      const name = typeof l === 'string' ? l : l?.name;
      if (name) out.add(name);
    }
  }
  const applied = (payload as { label?: { name?: string } }).label?.name;
  if (applied) out.add(applied);
  return [...out];
}

export class Router {
  private config: RoutingConfig;
  private candidatesByRepo: Map<string, Candidate[]>;

  constructor(configPath: string = 'routing-config.yaml') {
    const configContent = readFileSync(configPath, 'utf-8');
    this.config = load(configContent) as RoutingConfig;
    this.candidatesByRepo = this.buildCandidates();

    Logger.info('Router initialized', {
      hermesCount: Object.keys(this.config.hermes).length,
      repoCount: this.candidatesByRepo.size,
    });
  }

  targetCount(): number {
    return Object.keys(this.config.hermes).length;
  }

  repoCount(): number {
    return this.candidatesByRepo.size;
  }

  private buildCandidates(): Map<string, Candidate[]> {
    const map = new Map<string, Candidate[]>();
    for (const [id, target] of Object.entries(this.config.hermes)) {
      for (const repo of target.repos) {
        const list = map.get(repo) ?? [];
        list.push({ id, target });
        map.set(repo, list);
      }
    }
    return map;
  }

  /**
   * Resolve which Hermes target owns this payload. Order of precedence:
   *  1. a candidate whose `labels` intersects the payload's labels (first label-declaring
   *     candidate in config order wins) — this is how a work item reaches a specialist
   *     profile (`frontend` → frontend-developer, `research` → research, ...);
   *  2. a candidate with no `labels` (the default/orchestrator target);
   *  3. `*` catch-all repo.
   * Does no network I/O; forwarding is done by the Forwarder (async, retried, DLQ'd).
   */
  resolve(payload: WebhookPayload): RouteLookup {
    const repo = payload.repository?.full_name ?? '';
    Logger.debug('Routing webhook', { repo });

    const candidates = this.candidatesByRepo.get(repo) ?? this.candidatesByRepo.get('*') ?? [];
    if (candidates.length === 0) {
      Logger.warn('Unassigned repo', { repo });
      return { repo, target: undefined };
    }

    const labels = payloadLabels(payload);
    if (labels.length > 0) {
      for (const { target } of candidates) {
        const wanted = target.labels ?? [];
        const matched = labels.find((l) => wanted.includes(l));
        if (matched) {
          Logger.info('Label-matched target', { repo, label: matched, target: target.name });
          return { repo, target, matchedLabel: matched };
        }
      }
    }

    const fallback = candidates.find(({ target }) => !target.labels || target.labels.length === 0);
    if (fallback) {
      return { repo, target: fallback.target };
    }

    Logger.warn('No default target for repo (all candidates are label-scoped)', { repo });
    return { repo, target: undefined };
  }
}
