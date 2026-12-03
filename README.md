# San Chuan

_Pitches you can trust. Games you can count on._ Working name, pending a domain and trademark check
([ADR 0012](docs/adr/0012-working-product-name.md)); the repo keeps the name `sport-club-management`.

Club management for amateur football in Vietnam: attendance and RSVP, club funds, fines and match
fees in VND, anonymous MVP votes, season tables.

- Working agreement, layer rules, commands, Definition of Done: [CLAUDE.md](CLAUDE.md)
- Design system and performance budgets: [DESIGN.md](DESIGN.md)
- Where we are and what is next: [docs/status.md](docs/status.md), [docs/roadmap.md](docs/roadmap.md)
- Decisions: [docs/adr](docs/adr)

## Quick start

```bash
corepack enable            # or: npm i -g pnpm@10
pnpm install
cp .env.example .env.local # Clerk keys optional; without them sign-in shows a setup notice
pnpm dev                   # web http://localhost:3000, api http://127.0.0.1:4000
pnpm verify                # what CI runs; must exit 0
```

Requires Node >= 22.12.

## Layout

```
apps/web            Next.js 15 + React 19 (public pages + club dashboard)
apps/api            Hono API for the Zalo Mini App and Expo app
packages/core       domain logic + tenant-scoped repositories
packages/contract   Zod schemas (the API contract) + OpenAPI generation
docs/               status, roadmap, ADRs
```

## Containers

```bash
docker compose up --build   # web on :3000
docker build --target api -t scm-api .
```
