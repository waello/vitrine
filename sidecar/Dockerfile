# Vitrine Fetcher Node (Fast HTTP PB + Optional Headless Playwright Chromium)
#
# Lightweight Fast HTTP PB build (~150 MB RAM, ~350 ms/lookup):
#   docker build -f sidecar/Dockerfile -t vitrine-fetcher .
#
# Full Playwright Chromium build (adds JS SPA rendering + Google Maps Menu tab):
#   docker build -f sidecar/Dockerfile --build-arg WITH_PLAYWRIGHT=1 -t vitrine-fetcher-pw .

FROM node:22-slim

ARG WITH_PLAYWRIGHT=0

WORKDIR /app

# Minimal production dependencies for scripts/gosom-service.mjs
RUN npm init -y >/dev/null 2>&1 \
  && npm install --no-audit --no-fund ipaddr.js undici

# Optional Playwright + headless Chromium for /render-page and Maps Menu tab
RUN if [ "$WITH_PLAYWRIGHT" = "1" ]; then \
      npm install --no-audit --no-fund playwright-core \
      && npx playwright-core install --with-deps chromium; \
    fi

COPY scripts/gosom-service.mjs scripts/gosom-menu-links.mjs scripts/vitrine-fast-pb.mjs ./scripts/

ENV NODE_ENV=production
ENV VITRINE_SIDECAR_HOST=0.0.0.0
ENV PORT=8788
ENV VITRINE_MAPS_CONCURRENCY=4

EXPOSE 8788

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8788) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "scripts/gosom-service.mjs"]
