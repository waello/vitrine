# Vitrine Fetcher Swarm Node

Dedicated Node.js extraction node for Vitrine that runs outside Cloudflare Workers' shared IP range so Google Maps, Glovo/website menus, Instagram, and TikTok resolve cleanly without edge HTTP 429 rate limits.

## Capabilities

- **Fast Direct HTTP PB Engine (`~350 ms`)**: Resolves short links (`maps.app.goo.gl`, `g.page`, `g.co/kgs`, `goo.gl/maps`) and extracts full 22-field Google Maps data (name, address, phone, rating, review count, hours, photos, reviews, website, social links, ordering links like Glovo) with **zero browser overhead**.
- **Optional Headless Playwright Chromium**: Set `WITH_PLAYWRIGHT=1` to also extract Google Maps Menu tabs, virtualized menu photo albums, and JS-rendered SPAs via `POST /render-page`.
- **Node-Level LRU Cache**: Repeat lookups return in `<2 ms` (30-minute TTL, 500 entries).
- **Proxy Pool Rotation (`VITRINE_PROXY_URLS`)**: Comma-separated list of your HTTP/HTTPS proxy URLs with round-robin rotation and per-proxy cooldown on 429/5xx.
- **Multi-Node Swarm Routing (`VITRINE_SIDECAR_URLS`)**: Deploy 2+ nodes across different hosts/regions (e.g., Paris + Madrid + Hetzner VPS) — Vitrine automatically round-robins across healthy nodes and fails over immediately if any node is throttled or busy.
- **Bearer Auth (`VITRINE_SIDECAR_TOKEN`)**: Secures `/lookup`, `/render-page`, and `/storefront` while keeping `GET /health` open for orchestrators.

---

## Quick Start

### 1. Run Locally (Zero Docker)

```sh
VITRINE_SIDECAR_TOKEN="change-me" node scripts/gosom-service.mjs
```

Verify:

```sh
curl http://127.0.0.1:8788/health
```

### 2. Run with Docker

```sh
# Fast HTTP PB mode (~150 MB image, ~350 ms/lookup)
docker compose -f sidecar/docker-compose.yml up -d --build

# Or with headless Playwright Chromium
WITH_PLAYWRIGHT=1 docker compose -f sidecar/docker-compose.yml up -d --build
```

### 3. Deploy a Multi-Node Swarm (Fly.io / Railway / Render / VPS)

**Fly.io (1-command Europe swarm close to Tunisia):**

```sh
fly launch --config sidecar/fly.toml --dockerfile sidecar/Dockerfile --no-deploy
fly secrets set VITRINE_SIDECAR_TOKEN="$(openssl rand -hex 24)"
fly deploy --config sidecar/fly.toml --dockerfile sidecar/Dockerfile
```

### 4. Connect to Your Vitrine Cloudflare Worker

Set these secrets/env vars on your Vitrine deployment:

```sh
# Comma-separated list of 1 or more fetcher nodes (automatic round-robin + failover)
VITRINE_SIDECAR_URLS="https://vitrine-fetcher-1.fly.dev,https://vitrine-fetcher-2.up.railway.app"
VITRINE_SIDECAR_TOKEN="<same-secret-as-above>"
```

Optional proxy pool on each node:

```sh
VITRINE_PROXY_URLS="http://user:pass@proxy1.example:8080,http://user:pass@proxy2.example:8080"
```
