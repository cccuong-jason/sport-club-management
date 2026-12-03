# 0002. Web on Next.js 15 + React 19, calling core on the server

- Status: Accepted
- Date: 2026-12-03

## Context

The app ran Next 15 with React 18, a configuration Next's App Router does not target. Pages and
server actions queried MongoDB directly with Mongoose, with no shared tenant guard.

## Decision

- Stay on Next.js 15 (App Router) and move to React 19.
- Server components and server actions call `@scm/core` directly, in-process. The web app does
  not call `apps/api` over HTTP; that would add latency and a second auth hop for no benefit.
- `'use client'` files may only import `@scm/core/domain` (pure, isomorphic helpers). Lint rule
  `scm/client-no-server-core` enforces this.
- Linting moves from `next lint` (deprecated) to the ESLint 9 CLI with a flat config.
- Unit tests move from Jest to Vitest (ADR 0007).

## Consequences

- Web and API share one implementation of every rule, through core.
- Upgrading to Next 16 later is a separate decision; nothing here blocks it.
