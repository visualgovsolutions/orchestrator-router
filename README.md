# Orchestrator Router

Central webhook router for GitHub → Hermes orchestration.

## Purpose

Receives webhooks from a GitHub App (installed on multiple repos) and routes them to the appropriate Hermes deployment based on repository name.

## Architecture

```
GitHub Org (100+ repos)
  └─ GitHub App
     └─ Webhook → Orchestrator Router
                   ↓
         Routes based on repo:
         ├─ 20 repos → Hermes 1
         ├─ 50 repos → Hermes 2
         └─ 30 repos → (unassigned)
```

## Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Configure routing

Edit `routing-config.yaml` to map repos to Hermes deployments:

```yaml
hermes:
  hermes1:
    name: "Hermes 1"
    url: "https://hermes1.example.com"
    repos:
      - visualgovsolutions/repo-1
      - visualgovsolutions/repo-2
      # ... add more repos
```

### 3. Run development server

```bash
npm run dev
```

Server runs on `http://localhost:3000`

### 4. Build for production

```bash
npm run build
npm start
```

## Configuration

### Environment variables

- `PORT` — Server port (default: 3000)
- `ROUTING_CONFIG` — Path to routing config file (default: `routing-config.yaml`)
- `GITHUB_WEBHOOK_SECRET` — GitHub webhook secret (required)
- `FORWARD_MAX_ATTEMPTS` — Attempts per delivery before dead-lettering (default: 3)
- `FORWARD_TIMEOUT_MS` — Per-attempt HTTP timeout in ms (default: 10000)
- `FORWARD_BACKOFF_MS` — Base retry backoff (default: 500; attempt n waits base * 2^(n-1))
- `DLQ_PATH` — JSON-lines dead-letter file (default: `/var/lib/orchestrator-router/dlq.jsonl`)
- `DEBUG` — Enable debug logging

### Routing config

The `routing-config.yaml` file maps repos (and optionally work-item labels) to Hermes deployments:

```yaml
hermes:
  <hermes-id>:
    name: <display-name>
    url: <hermes-webhook-url>
    path: /webhooks/<route-name>
    repos:
      - <org>/<repo-name>
    labels: [frontend]        # optional: route to this target when a payload label matches
```

Precedence for a delivery:

1. a target whose `labels` intersects the payload's labels (first such target in config order wins) —
   used for specialist-profile routing (e.g. `frontend` → frontend-developer profile);
2. a target with no `labels` for that repo (the default/orchestrator);
3. a `*` repo catch-all.

## API

### POST /webhooks/github

Receives GitHub webhook payloads, verifies the HMAC signature, resolves the repo
target and acks GitHub immediately (`202`) — forwarding runs in the background.

**Delivery guarantees:** each forward is retried `FORWARD_MAX_ATTEMPTS` times with
exponential backoff (`FORWARD_BACKOFF_MS`). A delivery that still fails is appended
to `DLQ_PATH` as a JSON line (`timestamp`, `delivery`, `repo`, `event`, `target`,
`url`, `attempts`, `error`, `body_base64`) instead of returning 500 to GitHub.
Unassigned repos return `200` with `routed: false`.

**Response (routed):**
```json
{
  "success": true,
  "accepted": true,
  "routed": true,
  "target": "Orchestrator (hostinger-vps)",
  "repo": "visualgovsolutions/orchestrator-router",
  "event": "issues"
}
```

### GET /health

Health check endpoint. Includes `pending` (in-flight forwards) and `dlq` (dead-letters
written since start).

## Deployment

### Docker

```dockerfile
FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production
COPY dist ./dist
COPY routing-config.yaml ./
CMD ["node", "dist/index.js"]
```

### systemd

```ini
[Unit]
Description=Orchestrator Router
After=network.target

[Service]
Type=simple
User=router
WorkingDirectory=/opt/orchestrator-router
ExecStart=/usr/bin/node dist/index.js
Restart=always

[Install]
WantedBy=multi-user.target
```

## GitHub App Setup

1. Create GitHub App at org level
2. Permissions: `issues`, `pull_requests`, `contents` (read/write)
3. Webhook URL: `https://your-router.example.com/webhooks/github`
4. Events: Issues, Issue comment, Pull request, Pull request review
5. Install on repos you want to orchestrate

## Logging

Structured JSON logging to stdout:

```json
{
  "level": "info",
  "timestamp": "2024-12-17T18:00:00.000Z",
  "message": "Webhook routed",
  "data": {
    "repo": "visualgovsolutions/repo-1",
    "target": "Hermes 1",
    "event": "issue"
  }
}
```

## Development

```bash
# Run with auto-reload
npm run dev

# Type check
npx tsc --noEmit

# Build
npm run build
```

## License

MIT
