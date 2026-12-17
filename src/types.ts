export interface HermesTarget {
  name: string;
  url: string;
  /** Webhook path under `url` that accepts GitHub events (default: /webhooks/github). */
  path?: string;
  repos: string[];
}

export interface RoutingConfig {
  hermes: Record<string, HermesTarget>;
}

export interface WebhookPayload {
  action: string;
  repository: {
    full_name: string;
    name: string;
    owner: {
      login: string;
    };
  };
  issue?: {
    number: number;
    title: string;
    body?: string;
    labels: Array<{ name: string }>;
  };
  pull_request?: {
    number: number;
    title: string;
    body?: string;
  };
  comment?: {
    body: string;
  };
  [key: string]: unknown;
}

export interface RoutingResult {
  routed: boolean;
  target?: HermesTarget;
  repo: string;
  event: string;
}
