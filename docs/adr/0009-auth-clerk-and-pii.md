# 0009. Auth stays Clerk; remove legacy auth and personal data we do not need

- Status: Accepted
- Date: 2026-12-03

## Context

The app moved from NextAuth to Clerk but kept `next-auth`, `bcryptjs`, a hard-coded default
password hash on new users, and a `citizenId` (CCCD) field. Vietnam's personal data law
(personal data protection law 91/2025) requires a purpose for every piece of personal data
collected; we have none for national ID numbers.

## Decision

- Clerk remains the only auth. Roles live per club in `club_members`, not on the user.
- Remove `next-auth`, `bcryptjs`, `zustand` and the unused `@tanstack/react-query`.
- Remove `passwordHash` and `citizenId` from the user model, the forms and the actions. We do not
  collect CCCD.
- Personal data (email, phone, date of birth) is sent to the client only on screens that need it
  (the user's own profile, an admin's member detail), never in lists.

## Consequences

- Existing Mongo documents may still hold those fields; the Postgres schema does not have them,
  so they are dropped on migration.
