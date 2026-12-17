import crypto from 'crypto';
import { WebhookPayload } from './types.js';

export interface NormalizedPayload {
  rawBody: Buffer;
  signature: string;
}

/**
 * GitHub issue-shaped events carry the item number at `issue.number`, so a stock Hermes
 * webhook route can coalesce them with `coalesce.key: "{repository.full_name}#{issue.number}"`.
 * `pull_request` / `pull_request_review` payloads carry it at `pull_request.number` instead
 * and have no `issue` object — stock Hermes then logs `coalesce key ... unresolved` and
 * dispatches every event separately.
 *
 * To keep Hermes core unpatched (updates must not wipe this feature) the router fills in
 * `issue.number` for those payloads and re-signs the new body with the same shared secret
 * the Hermes route verifies against. Payloads that already have `issue.number` (issues,
 * issue_comment) are forwarded byte-for-byte unchanged.
 *
 * Returns null when no normalisation is needed.
 */
export function normalizeForCoalescing(
  rawBody: Buffer,
  payload: WebhookPayload,
  secret: string,
): NormalizedPayload | null {
  const existing = (payload as { issue?: { number?: unknown } }).issue?.number;
  if (typeof existing === 'number' && Number.isFinite(existing)) {
    return null;
  }

  const pr = (payload as { pull_request?: { number?: unknown } }).pull_request?.number;
  const top = (payload as { number?: unknown }).number;
  const number = typeof pr === 'number' && Number.isFinite(pr)
    ? pr
    : (typeof top === 'number' && Number.isFinite(top) ? top : undefined);
  if (number === undefined) {
    return null;
  }

  const obj = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>;
  const issue = (obj.issue && typeof obj.issue === 'object' ? obj.issue : {}) as Record<string, unknown>;
  obj.issue = { ...issue, number };

  const newBody = Buffer.from(JSON.stringify(obj));
  const signature = 'sha256=' + crypto.createHmac('sha256', secret).update(newBody).digest('hex');
  return { rawBody: newBody, signature };
}
