# CLAUDE.md

Working agreement for humans and agents in this repo. `AGENTS.md` points here.
Read `docs/status.md` first (where we are, what is next), then the ADRs in `docs/adr/`.

## Product in one line

Club management for amateur football in Vietnam ("da phui"): attendance and RSVP, club funds,
penalties and match fees in VND, anonymous MVP votes, season tables. Vietnamese first (`vi` is
the default locale), English second.

Working product name: San Chuan (id `san-chuan`), pending a domain/trademark check (ADR 0012).
Code knows only `BRAND.id` (`packages/contract/src/brand.ts`); the display name and tagline are the
`Brand.name` / `Brand.tagline` messages (ADR 0013). Other messages take the name as the `{brand}` value.

## Workspaces

| Path                | Package         | What it is                                                                               | May import                    |
| ------------------- | --------------- | ---------------------------------------------------------------------------------------- | ----------------------------- |
| `apps/web`          | `@scm/web`      | Next.js 15 App Router, React 19. Public pages and the club dashboard.                    | `@scm/core`, `@scm/contract`, `@scm/card` |
| `apps/api`          | `@scm/api`      | Hono on Node. HTTP API for the Zalo Mini App and the Expo app (later phases).            | `@scm/core`, `@scm/contract`  |
| `apps/worker`        | `@scm/worker`   | Crawl worker: pg-boss queues, run log, recrawl schedules, `crawl` CLI (ADR 0018).               | `@scm/core`, `@scm/crawler`, `@scm/contract` |
| `apps/edge`          | `@scm/edge`     | Edge Workers on workers.dev in front of the self-hosted stack, via Workers VPC (ADR 0050).      | nothing (self-contained)      |
| `packages/crawler`   | `@scm/crawler`  | Crawl pipeline, sources, normalizers, LLM extraction. No database: interfaces only.            | `@scm/contract`, its own deps      |
| `packages/core`     | `@scm/core`     | Domain logic and repositories. Every repository is scoped to one club.                   | `@scm/contract`, its own deps |
| `packages/card`     | `@scm/card`     | The player card as SVG markup, its colours and picture frame (ADR 0076). Web, shared picture, app. | nothing                       |
| `packages/contract` | `@scm/contract` | Zod schemas = the API contract. Generates OpenAPI (`pnpm --filter @scm/contract build`). | `zod` only                    |
| `tooling/eslint`    | (not a package) | Local lint rules (`no-color-literals`, `client-no-server-core`).                         |                               |
| `tooling/ci`        | `@scm/ci`       | CI and deploy checks: Lighthouse ratchet, licence allowlist, env templates (ADR 0042).   | `zod` only; reads files       |
| `deploy/`           | (not a package) | VPS deploy: compose (Caddy, API, worker), `deploy.sh`, env templates (names only).       |                               |

### Layer rule

```
apps/web ──┐
           ├──> packages/core ──> packages/contract ──> zod
apps/api ──┘          ▲                    ▲
                      └── never imports apps/*, next, react, hono, clerk
```

- `web -> core/contract`, `api -> core/contract`, `core -> contract`. Nothing imports `apps/*`.
- `worker -> core/crawler/contract`, `crawler -> contract`. Core never imports the crawler, and the
  crawler never imports core (the worker adapts core's crawler store to the crawler's interfaces).
- Server components and server actions in `apps/web` call `@scm/core` directly. They do not go
  through `apps/api`. Mobile clients (Zalo Mini App, Expo) go through `apps/api`.
- `'use client'` files may import `@scm/core/domain` (pure, isomorphic) but never `@scm/core`
  (server-only: database, crypto).
- Use package entry points (`@scm/core`, `@scm/contract`), never deep paths into `src/`.

ESLint enforces all of the above (`eslint.config.mjs`). A boundary error is a design problem,
not a lint problem: move the code, do not disable the rule.

## Commands

All from the repo root. Node >= 22.12, pnpm 10 (`corepack enable` or `npm i -g pnpm@10`).

| Command                                    | What it does                                                                                          |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `pnpm install`                             | Install all workspaces.                                                                               |
| `pnpm dev`                                 | Web on :3000 and API on :4000 (Turborepo).                                                            |
| `pnpm verify`                              | Format check, typecheck, lint, unit tests, build, bundle-size check, in every workspace. Must exit 0. |
| `pnpm test`                                | Unit tests (Vitest) in every workspace.                                                               |
| `pnpm test:integration`                    | Integration tests against a real Postgres (PGlite in-process; see ADR 0007).                          |
| `pnpm db:generate`                         | Generate a migration from `packages/core/src/db/schema.ts` (drizzle-kit).                             |
| `pnpm db:migrate`                          | Bootstrap roles/extensions, then apply migrations (`DATABASE_MIGRATION_URL` or `DATABASE_URL`, session mode). |
| `pnpm db:check` / `pnpm db:bootstrap`      | Report missing extensions, roles, migrations / grant roles to service logins (ADR 0034).              |
| `pnpm db:export` / `pnpm db:import`        | Move the data to another Postgres + PostGIS (`docs/engineering/deployment.md`).                       |
| `POSTGRES_PASSWORD=… docker compose up db` | Local Postgres (PostGIS image) on 127.0.0.1:5432.                                                     |
| `pnpm --filter @scm/worker crawl --area <id> --source osm --dry-run` | One crawl run in-process on an in-memory database; prints the run's counts. |
| `pnpm --filter @scm/worker games --source vmito --dry-run` | Reads another site's public list of open games and prints the cleaned facts (ADR 0074). No database. |
| `pnpm e2e`                                 | Playwright + axe against a production build of web (`pnpm build` first).                              |
| `pnpm --filter @scm/ci env-docs`           | Check that `deploy/*.env.example` documents every env var the code reads (also part of `pnpm verify`). |
| `docker build --target api\|worker .`      | Production images (CI builds them; `docs/engineering/deployment.md` section 6 for the VPS).           |
| `pnpm format`                              | Prettier write.                                                                                       |
| `pnpm --filter @scm/web <script>`          | Run one workspace's script.                                                                           |

Server code in `apps/web` gets the database with `getDb()` and the caller with
`requireClub()` / `requireAdmin()` (`apps/web/src/lib/server/`); server actions wrap their body
in `clubAction()` and return a result code (a key under `Actions`), never a sentence. Uploads go through `getStorage()` (R2 or local disk) after
`prepareImageUpload()` validated the bytes.

Env: copy `.env.example` to `.env.local` at the repo root. Web and API both read it. Without
Clerk keys the web app runs in fallback mode; without Sentry/PostHog keys observability is a no-op.

## Definition of Done

A change is done when all of these hold:

1. `pnpm verify` exits 0 locally and in CI.
2. New or changed logic in `packages/core` has unit tests. Anything that touches tenant data has
   an integration test that proves club A cannot read or write club B.
3. API changes: the schema lives in `packages/contract`, the route is in `routes.ts`, the handler
   parses its response through the schema, and errors are `application/problem+json` with a `code`.
4. UI changes: checked in the running app at 390px and 1440px, light and dark; Playwright smoke
   updated if a main flow changed; no new axe serious/critical violations; bundle budgets hold
   (`apps/web/bundle-budgets.json`; the baseline in `bundle-baseline.json` may only go down).
5. New env vars are documented (name and comment, no value) in the matching `deploy/*.env.example`.
6. User-facing strings are in `apps/web/src/messages/{vi,en}.json` (same keys in both; Vietnamese is
   complete) and nowhere else. No Vietnamese anywhere outside those two files (ADR 0013).
7. Money is integer VND end to end and displayed with `Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' })`.
8. `docs/status.md` is updated if the change moves the plan; a new decision gets an ADR.
9. Conventional Commit messages (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`, `build:`).

## Never

- **Never query without `clubId`.** Every repository function for club-owned data takes
  `clubId` as a required argument (`ClubContext`). Postgres RLS on `club_id` is the second wall,
  not the first.
  Venue data is global, not club-owned: it goes through `withVenueReader` / `withVenueWriter`
  and a `VenueActor` instead (ADR 0015); `observations` is append-only.
- **Never put hex/rgb/hsl colors in components.** Use tokens from `apps/web/src/styles/tokens.css`
  through Tailwind classes or `var(--token)`. Lint enforces it.
- **Never write Vietnamese in code.** Identifiers, comments, strings, slugs, file names, tests,
  docs, commit messages and phase names ("Phase 0..3") are English. Vietnamese lives only in
  `apps/web/src/messages/vi.json` (English twin in `en.json`), read through next-intl. Actions and
  the API return codes; notifications store a message key + params. Lint (`scm/no-vietnamese`)
  and `scripts/check-no-vietnamese.mjs` (in `pnpm verify`) enforce it (ADR 0013).
- **Never use `any`.** Use `unknown` and narrow, or write the type. (A short legacy list in
  `eslint.config.mjs` is being emptied; never add to it.)
- **Never push to `main`.** Work on a branch, open a PR, let CI run.
- **Never put secrets in code**, in committed env files, in logs or in error responses.
  `.env.example` holds names and safe defaults only.
- Never send personal data to the client that the screen does not need (no email or phone in
  lists; never national ID; we do not collect CCCD).
- Never add emoji or another icon set; use `Icon` (`apps/web/src/components/icons`, ADR 0065).
- Never show invented numbers (fake KPIs, testimonials, "500+ clubs"). Real data or nothing.

## Recipes

### New API endpoint

1. In `packages/contract/src/<area>.ts`, define request/response schemas with Zod. Export them
   from `src/index.ts`.
2. Add the route to `packages/contract/src/routes.ts` (`method`, `path`, `operationId`, `auth`,
   `params`/`query`/`body`, `responses` including the problem responses).
3. In `apps/api/src/`, mount the handler for that path. Parse input with the contract schema,
   resolve the caller's `ClubContext`, call `@scm/core`, and answer with
   `reply(c, ResponseSchema, body)`. Throw `HttpProblem(code)` or a `DomainError` for errors; the
   app's `onError` turns them into problem+json.
4. Tests: `apps/api/test/<area>.test.ts` with `app.request()` covering success, validation
   failure (400 `validation_failed`), auth failure and cross-club access (404 `not_found`).
5. `pnpm --filter @scm/contract build` regenerates `dist/openapi.json`; check the diff makes sense.

### New repository (tenant-scoped)

1. Table in `packages/core/src/db/schema.ts` with `club_id uuid not null`, child rows referencing
   parents by `(id, club_id)`, and the table name added to `CLUB_OWNED_TABLES`.
   `pnpm db:generate`, then a custom migration (`drizzle-kit generate --custom`) that enables and
   forces RLS and adds the `club_id = app_club_id()` policy, like `drizzle/0001_rls.sql`.
2. `packages/core/src/repositories/<name>.ts`: every exported function takes
   `(db, ctx: ClubContext, ...)`, runs inside `withClub(db, ctx, tx => …)` and filters by
   `ctx.clubId` in SQL. Ids from callers go through `assertId`. Admin-only functions call
   `requireAdmin(ctx)`. No optional `clubId`, no "all clubs" variant. Writes that move money run
   in that one transaction and lock the row they settle.
3. Return plain DTOs (no ORM rows with extra columns). Strip PII the caller does not need.
4. Export it from `packages/core/src/repositories/index.ts`.
5. Add a case per exported function to `packages/core/test/tenant-isolation.int.test.ts`
   (club A's context aimed at club B's ids must fail or return nothing). The suite fails if an
   exported repository function has no case, and checks club B's rows are unchanged at the end.

### New user-facing text

1. Add the key to `apps/web/src/messages/vi.json` and the same key to `en.json` (a unit test
   fails on differing key sets or ICU arguments; `t()` keys are type-checked against `en.json`).
2. Server components: `const t = await getTranslations('Ns')`; client components:
   `useTranslations('Ns')`. Dates: `formatDate(d, locale)` with `getLocale()` / `useLocale()`.
3. Server action messages: a flat key under `Actions`, returned via
   `clubAction(body, { success: 'areaThingDone', conflict: '...' })` or `fail('code')`; the
   client shows it with `useAction` / `useActionToast` (`apps/web/src/hooks/use-action.ts`).
   Values named `amount` / `*Amount` are integer VND and get formatted for display.
4. Notifications: `notify(db, ctx, { messageKey, params })` from `@/lib/server/notify` with a key
   under `Notifications.messages`. Never store rendered text.
5. Tests assert message keys (the unit-test mock renders `Namespace.key`); e2e reads expected
   copy from the messages files.

## UI validation (agents)

For UI or UX work, look at the running app (Playwright MCP or `pnpm e2e`), not only the code.
Check states (empty, loading, error), both viewports and both themes. If validation keeps failing
after 3 to 5 real attempts, stop and ask to narrow the scope instead of looping.
