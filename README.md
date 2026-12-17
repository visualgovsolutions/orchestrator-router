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

> Integration spec for the Hermes side (multiplexed gateway webhook listener, route binding to the `orchestrator` profile, signature verification, deployment): [docs/GITHUB-ORCHESTRATION-SPEC.md in hermes-secondbrain](https://github.com/visualgovsolutions/hermes-secondbrain/blob/main/docs/GITHUB-ORCHESTRATION-SPEC.md).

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
- `DEBUG` — Enable debug logging

### Routing config

The `routing-config.yaml` file maps repos to Hermes deployments:

```yaml
hermes:
  <hermes-id>:
    name: <display-name>
    url: <hermes-webhook-url>
    repos:
      - <org>/<repo-name>
      - ...
```

## API

### POST /webhooks/github

Receives GitHub webhook payloads and routes them to the appropriate Hermes.

**Request:** GitHub webhook payload (issues, pull_requests, comments)

**Response:**
```json
{
  "success": true,
  "routed": true,
  "target": "Hermes 1",
  "repo": "visualgovsolutions/repo-1",
  "event": "issue"
}
```

### GET /health

Health check endpoint.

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
