# 0013. Code is English; Vietnamese lives only in the message catalogs

- Status: Accepted
- Date: 2026-12-03

## Context

Vietnamese was spread through the code: toasts and errors returned by server actions,
notification text stored in the database, labels hardcoded in components, comments, test names,
seed data, docs and phase names. The English locale showed Vietnamese on most signed-in pages,
and copy could not be reviewed or changed in one place. The owner set a rule: code never
contains Vietnamese.

## Decision

- Identifiers, comments, string constants, slugs, file names, tests, docs (README, CLAUDE.md,
  DESIGN.md, ADRs, status, roadmap), commit messages and phase names ("Phase 0..3") are English.
- Vietnamese exists only as user-facing text in `apps/web/src/messages/vi.json`, with the
  English counterpart under the same key in `en.json`. Components read it through next-intl
  (`getTranslations` on the server, `useTranslations` on the client).
- Server actions return a result **code** (a key under `Actions`) and values, never a sentence:
  `clubAction(body, { success: 'fundsTransactionAdded', ... })`. The client renders it with
  `useAction` / `useActionToast` (`apps/web/src/hooks/use-action.ts`).
- Notifications store a **message key** (under `Notifications.messages`) and JSON params
  (`notifications.message_key`, `notifications.params`), not text, so each reader sees them in
  their own locale. Rows written before this change render a generic line (`legacy`).
- The API answers with problem+json `code`s; clients own the sentences.
- The brand keeps only an ASCII id in code (`BRAND.id`); the display name and tagline are
  `Brand.name` / `Brand.tagline` messages (amends ADR 0012).
- Dates and relative times are formatted with `Intl` for the active locale; money stays integer
  VND shown in the `vi-VN` format (`150.000 ₫`) in every locale (CLAUDE.md DoD 6).
- Enforcement: the ESLint rule `scm/no-vietnamese` (strings, template literals, JSX text,
  identifiers, comments) and `scripts/check-no-vietnamese.mjs` in `pnpm verify` (every tracked
  text file and file name; the only allowlist is `apps/web/src/messages/*.json`). A unit test
  keeps `vi.json` and `en.json` on identical key sets with the same ICU arguments, and message
  keys are type-checked against `en.json` (`apps/web/src/global.d.ts`).

## Consequences

- The English locale is complete wherever a key exists; a missing key fails typecheck.
- Unit tests assert on message keys (the test mock of `useTranslations` returns
  `Namespace.key`); e2e tests read the strings they expect from the messages files.
- Test and seed data use English or ASCII names.
- Text that must mention Vietnamese words in docs uses ASCII (for example "da phui" for amateur
  football) or describes them in English.
