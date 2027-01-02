# 0096. The privacy page and the terms say what the code does

- Status: Proposed (the owner reads first; the four open values and a legal check are still missing)
- Date: 2027-01-03
- Builds on: ADR 0055 and 0067 (location), 0069 (account deletion), 0076 (card picture), 0013 (messages)

## Context

People give the site their name, email address, picture and games, and no page said what happens with them. Law 91/2025/QH15 and
Decree 356/2025/ND-CP are in force since 1 January 2026; Decree 13/2023, which older ADRs (0033, 0039) cite, is repealed.

## Decision

- **Two public pages**, `/[locale]/privacy` and `/[locale]/terms`, in both languages, drawn by the server from the messages
  (`Legal`). They load no script of their own and count as public pages in `bundle-budgets.json`.
- **Every sentence rests on a fact in the code.** The pull request that adds the pages holds the table of facts with the file for each
  row. A change to what is stored, shown, sent or kept changes the page in the same pull request.
- **What the code does not keep, the page does not promise.** Those gaps are listed in the pull request, not smoothed over on the page.
  Sentry, PostHog and SMS have no key in production and are not named. Switching one on means changing the page first.
- **The open values stand in one file**, `apps/web/src/lib/legal.ts`: who is responsible, the contact address, the minimum age and the
  date in force. While one is missing, both pages answer 404 and the links in the landing's foot, under the sign-up form and on the
  account page are not there. Where `COMPONENT_GALLERY=true` (review and e2e) they show as a draft, with the gaps in brackets.
- **Clerk's development instance is named as what it is**, by `CLERK_TRIAL` in the same file. With a production instance (it needs a
  domain) that one value changes and the sentence goes.
- **Backups are named with both places:** the owner's server (7 daily, 4 weekly: about 4 weeks) and the private R2 bucket (daily 8 days,
  weekly 36, removed by the next nightly run: about 37 days). A change in `deploy/selfhost` changes the page.
- **No article numbers on the page**; the pull request has them. Each part opens with one line that is enough by itself.
- The consent text of the player card names Decree 356/2025 in place of the repealed one. Its meaning is the same, so the version of
  the terms stays and nobody is asked again.

## Consequences

- Opening the pages is one small change to one file, after the legal check.
- The page promises an answer within 2 working days and deletion within 20 days: somebody has to read that mailbox.
- Requests without a button (a copy of all data, a venue's correction) are handled by hand.
