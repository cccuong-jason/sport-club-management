# 0001. Monorepo: pnpm workspaces + Turborepo

- Status: Accepted
- Date: 2026-12-03

## Context

The product grows from one Next.js app to three clients (web, Zalo Mini App, Expo app) that share
the same domain rules and API contract. The old repo was a single Next.js app with domain logic,
data access and UI mixed in `src/lib` and server actions, which made it hard to test the rules
and impossible to share them.

## Decision

- pnpm workspaces with `apps/*` and `packages/*`; Turborepo runs tasks across them with caching.
- `apps/web` (Next.js), `apps/api` (Hono), `packages/core` (domain + repositories),
  `packages/contract` (Zod schemas). Future clients go in `apps/` (`apps/zalo`, `apps/mobile`).
- Internal packages ship TypeScript source (`exports` points at `src/*.ts`). Next transpiles them
  (`transpilePackages`); the API bundles them with tsup. No separate build step for packages.
- One root `pnpm verify` runs format check, typecheck, lint, unit tests, build and the bundle-size
  check in every workspace. CI runs exactly that.
- Shared config at the root: `tsconfig.base.json`, `eslint.config.mjs` (flat config with the
  layer rules), `.prettierrc.json`.

## Consequences

- Layer rules (web/api -> core/contract, core never imports apps) are enforced by ESLint.
- One lockfile (`pnpm-lock.yaml`); `package-lock.json` is gone. Contributors need pnpm 10
  (`corepack enable`).
- The Dockerfile builds from the repo root with targets `web` and `api`.
- Turbo remote cache is off; turning it on later is a CI-only change.
