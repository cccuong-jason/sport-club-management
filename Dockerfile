# syntax=docker/dockerfile:1
# Multi-target build for the monorepo.
#   docker build --target web -t scm-web .
#   docker build --target api -t scm-api .
#   docker build --target migrate -t scm-migrate .

FROM node:22-alpine AS base
RUN apk add --no-cache libc6-compat && corepack enable
WORKDIR /repo
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/web/package.json apps/web/
COPY apps/api/package.json apps/api/
COPY packages/core/package.json packages/core/
COPY packages/contract/package.json packages/contract/
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
RUN pnpm turbo run build --filter=@scm/web --filter=@scm/api

# One-off: apply database migrations (docker compose runs it before the app).
FROM deps AS migrate
COPY packages/core packages/core
COPY packages/contract packages/contract
CMD ["pnpm", "--filter", "@scm/core", "db:migrate"]

FROM node:22-alpine AS web
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs
COPY --from=build --chown=nextjs:nodejs /repo/apps/web/.next/standalone ./
COPY --from=build --chown=nextjs:nodejs /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=nextjs:nodejs /repo/apps/web/public ./apps/web/public
USER nextjs
EXPOSE 3000
CMD ["node", "apps/web/server.js"]

FROM node:22-alpine AS api
WORKDIR /app
ENV NODE_ENV=production \
    PORT=4000 \
    HOST=0.0.0.0
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 api
# The api bundle is self-contained (tsup noExternal), so no install step.
COPY --from=build --chown=api:nodejs /repo/apps/api/dist ./dist
USER api
EXPOSE 4000
CMD ["node", "dist/index.js"]
