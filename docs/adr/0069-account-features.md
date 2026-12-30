# 0069. The account: a forgotten password, our screens over Clerk

- Status: Proposed (owner asked for it, 30 Dec 2026)
- Date: 2026-12-30
- Builds on: ADR 0051 (the player shell), 0064 (the look of Clerk's forms), 0068 (the banner)

## Context

The app had Clerk's sign-in and sign-up forms and an item to sign out. The owner asked for the full set, with a forgotten
password first. The Clerk instance has: email (required, verified by a code), password (required) and Google. No phone, no
passkey, no second factor.

## Decision

### Clerk stays the identity provider; the screens are ours

- The browser talks to Clerk. **No password and no code passes our server**, and neither is stored or logged by us.
- The screens know small **ports** (`components/account/ports.ts`), not Clerk. `clerk-hooks.ts` puts Clerk behind them; the
  tests put a stand-in there (`fake/`), which the server renders only with test sign-in on.
- `clerk-hooks.ts` uses `useClerk` and the documented resources of the object it gives. A page that has Clerk's hooks but not its provider splits the
  chunk that all pages share and made each of them 0.6 KB heavier, so `/forgot-password` renders `AppProviders` itself.
- The items of the avatar menu load when a pointer or the focus comes near it. `/games` had 47 bytes left of its budget;
  every signed-in page is now 1.5 KB lighter than before this change.

### A forgotten password (`/[locale]/forgot-password`)

- Email, code, new password, signed in, on to the page they came for (or Home). The link stands under Clerk's form from the
  start; Clerk's own, which appears only after typing, is hidden.
- **The page says the same whether or not an address has an account.** Without one no code is sent, but the code step opens all the
  same; every code is "not right", and after three wrong ones a new code is needed, account or not.
- **An account made with Google** may have no way to reset. Where Clerk offers a code to sign in, that code signs them in.
  Else they see the code step like everybody, and both steps say that such an account needs no password and where to go.
- Saving a password signs out all other sessions.
- A second factor (app, phone, email, backup code) and Clerk's check of a new device have a step here. Any status
  this page does not know leads to the sign-in page, with words for it.
- A reload stays at its step: Clerk keeps the attempt, the tab keeps the address, the time and the number of tries
  (`sessionStorage`, one hour). Never the code or the password.

## Security notes

- **Open redirect.** `redirect_url` is reduced to a path of this app on the server (`returnPath`); anything else is
  dropped before the page renders.
- **Enumeration.** Our page does not tell. Clerk's API does: "user enumeration protection" is off, so whoever asks it
  directly, or uses the sign-in and sign-up forms, learns whether an address is known. A person who measures answers can
  also tell, since a code that is sent takes one request more. Only the setting at Clerk closes this.
- **Rate limits** are Clerk's: 5 new attempts and 3 codes per 10 seconds from one address, and a lock after repeated failures. The three
  tries and the 30 seconds between codes on our page are for people, not a protection.
- **Sessions.** The way out is a full page load, so nothing of an earlier session stays in memory.
- **Logs.** Nothing of this flow is logged. The address is not in a URL.

## Not now

- **Second factor, passkeys, phone:** off at Clerk. Each needs its own way to recover an account first. A second factor
  that is there already is handled.
- **Other social sign-ins:** Google covers the need; each one more is another way to lose or link an account.
- **Webhooks from Clerk:** they need a new secret and a public endpoint.

## Consequences

- Clerk's changes to its resources can break this page. The compiler checks the types; the behaviour was tried with the real
  clerk-js 6.50.6 against a faked API, and is not part of CI. That trial found what the stand-in could not: a finished attempt is gone
  from Clerk's client in the answer that finishes it.
- Not tried on the live instance: the real emails, Clerk's limits, and which factors a Google-only account gets.
