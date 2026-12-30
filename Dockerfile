# syntax=docker/dockerfile:1.12
# Images for the monorepo (ADR 0042). Build from the repo root:
#   docker build --target api    -t scm-api .
#   docker build --target worker -t scm-worker .     (also runs migrations: `migrate`)
#   docker build --target web    -t scm-web .        (self-host mode, ADR 0049; also local compose)
# Bases are pinned by digest; bump the tag and digest together (docs/third-party.md).

ARG NODE_IMAGE=node:22.23.5-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb

# ---- pnpm store, keyed only by the lockfile (cached across source changes) -----------------
FROM ${NODE_IMAGE} AS fetch
ENV CI=1 \
    NEXT_TELEMETRY_DISABLED=1 \
    TURBO_TELEMETRY_DISABLED=1
RUN npm install -g pnpm@10.34.9 && npm cache clean --force \
 && pnpm config set store-dir /pnpm/store --global
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY patches ./patches
RUN pnpm fetch --frozen-lockfile

# ---- API: one self-contained bundle (tsup noExternal), and sharp beside it (native) -----------
FROM fetch AS api-build
COPY . .
RUN pnpm install --frozen-lockfile --offline --filter '@scm/api...' \
 && pnpm --filter @scm/api build \
 && mkdir /sharp && cp -rL node_modules/.pnpm/sharp@*/node_modules /sharp/node_modules

FROM ${NODE_IMAGE} AS api
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4000
WORKDIR /app
COPY --from=api-build /repo/apps/api/dist ./dist
COPY --from=api-build /sharp/node_modules ./node_modules
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--enable-source-maps", "dist/index.js"]

# ---- Worker: TypeScript sources run by tsx, production dependencies only -------------------
FROM fetch AS worker-deps
COPY . .
RUN pnpm install --frozen-lockfile --offline --prod --filter '@scm/worker...'

FROM ${NODE_IMAGE} AS worker
ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    CRAWL_CACHE_DIR=/var/lib/scm/crawl-cache \
    CRAWL_STORAGE_DIR=/var/lib/scm/data/crawl \
    RETENTION_ARCHIVE_DIR=/var/lib/scm/data/retention
WORKDIR /repo
# The monorepo layout is kept: the worker finds config/ and areas through the repo root.
COPY --from=worker-deps /repo/package.json ./package.json
COPY --from=worker-deps /repo/node_modules ./node_modules
COPY --from=worker-deps /repo/packages/contract ./packages/contract
COPY --from=worker-deps /repo/packages/core ./packages/core
COPY --from=worker-deps /repo/packages/crawler ./packages/crawler
COPY --from=worker-deps /repo/apps/worker ./apps/worker
# Chromium headless shell for the social sources (ADR 0033), only in this image. --with-deps
# installs its system libraries with apt; the browser version follows the pinned playwright-core.
RUN apps/worker/node_modules/.bin/playwright-core install --with-deps --only-shell chromium \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /var/lib/scm/crawl-cache /var/lib/scm/data \
 && chown -R node:node /var/lib/scm
COPY --chmod=0755 docker/worker-entrypoint.sh /usr/local/bin/scm-worker
USER node
WORKDIR /repo/apps/worker
ENTRYPOINT ["/usr/local/bin/scm-worker"]
CMD ["worker"]

# ---- Web (self-host mode, ADR 0049; local compose) -------------------------------------------
FROM fetch AS web-build
# Next inlines NEXT_PUBLIC_* into the bundles at build time, so they are build arguments: public
# values only (CI passes GitHub repository variables, never secrets). Empty: fallback mode.
ARG NEXT_PUBLIC_APP_URL=
ARG NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=
ARG NEXT_PUBLIC_CLERK_SIGN_IN_URL=
ARG NEXT_PUBLIC_CLERK_SIGN_UP_URL=
ARG NEXT_PUBLIC_POSTHOG_HOST=
ARG NEXT_PUBLIC_POSTHOG_KEY=
ARG NEXT_PUBLIC_SENTRY_DSN=
COPY . .
RUN pnpm install --frozen-lockfile --offline --filter '@scm/web...' \
 && pnpm --filter @scm/web build

FROM ${NODE_IMAGE} AS web
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=web-build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=web-build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=web-build --chown=node:node /repo/apps/web/public ./apps/web/public
# Local-disk uploads (no R2): the storage adapter's default directory, a volume in self-host.
RUN install -d -o node -g node /app/.data/uploads
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
