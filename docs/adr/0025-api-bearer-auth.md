# 0025. API authentication: Clerk session tokens behind an Authenticator interface

- Status: Accepted
- Date: 2026-12-03

## Context

`apps/api` serves the Zalo Mini App and the Expo app. Until now it had only `/health`. The web app
signs users in with Clerk (ADR 0009) and calls core directly.

## Decision

- Handlers get the caller from an `Authenticator` (`apps/api/src/auth.ts`): `Authorization: Bearer
  <token>` in, `{ userId }` or nothing out. The Clerk adapter verifies the session token with
  `@clerk/backend` and maps its subject to our user (`getUserIdByClerkId`). Without
  `CLERK_SECRET_KEY` every signed-in route answers 401 `unauthenticated`; tests inject a fake.
- Club routes carry the club in the path (`/v1/clubs/{clubId}/...`). The caller's context comes
  from `resolveClubContext`; any club the caller is not an active member of is 404 `not_found`.
- Dependencies (database, authenticator, venue observation sink, clock) are passed to
  `createApp(deps)`; `src/index.ts` builds the real ones from the environment.
- Exceptions: the share-link preview (public projection only) and payment webhooks (provider key).

## Consequences

- Mobile sign-up (creating our user on first token) is a follow-up; until then a user must have
  signed in on the web once.
- Zalo Mini App sign-in will be another `Authenticator`, mapped to the same users.
