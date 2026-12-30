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
  every signed-in page is now 1.3 to 1.5 KB lighter than before this change.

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

### The account page (`/[locale]/profile/account`)

- Reached from the avatar menu and as a page of the Profile section: email, password, Google, signed-in devices, deleting it all.
- **A new email** is proved by a code first. Then our server reads it from Clerk by its id and says whether another account
  here has it; only then it becomes the primary one, our row follows, and the old address is removed. Left in place, the old mailbox
  could still reset the password. An address that comes from a connected Google account cannot be removed; that is said.
- **Google** can be disconnected only once there is a password: never the last way in.
- **A fresh proof.** Where Clerk demands one (ten minutes), our dialog asks for the password or a code and repeats the call. Who has nothing to
  show signs in again.
- `AccountTexts` names Clerk's provider a second time, for the shared chunk (see above); the inner one only hands its children on.

### Our data follows Clerk

- The server takes the **primary, verified** address from Clerk; it took the first in the list. An unverified one makes no account and links to none.
- `users.email` is written again after a change and on each visit of the account page. The browser never names an address.
- `/account-problem` replaces the error page: the address belongs to another account, it is not verified, or the account was deleted.
  When the other account has moved to another address at Clerk since, its row is corrected and the sign-in goes through.

### Deleting the account (`/profile/account/delete`)

| What a person has | What happens |
| --- | --- |
| Hosted game that is not over | **Blocks.** Cancel it, or wait |
| The only admin of a club with others in it | **Blocks.** Make somebody else admin |
| A club of one with a match ahead | **Blocks.** Cancel it, or wait |
| A club of one | Hidden, its invitation stops working; the record of its matches stays for the opponents |
| Places in games ahead | Given up; the next in line gets the offer |
| Hosted games that are over, places in them | Stay for the others, without name, bank details and note. Shares not yet paid become 0: nobody can receive them |
| Ratings given | Count in others' averages, without a name |
| Card, ratings received, notifications, push subscriptions, memberships, attendance, votes | Deleted |
| What they paid to a club | Stays without them, see below. The fund's totals do not change |
| Debts to clubs, and match fees reported but not yet confirmed | Said before the button; not a block. The record of them is deleted |
| Venue claims and confirmations | The venue stays, without the person |
| Photo | Deleted from storage |

#### Payments (owner's rule, 30 Dec 2026)

The money belongs to the club, so the record of it outlives the person. In every club, also ones they have left:

| Stays | Goes |
| --- | --- |
| Amount, dates, status, category, and the name of a collection of dues or of a match, which belong to the whole team | The link to the person, the reason of a fine, an admin's note on an entry in their name, the transfer reference, the note of a refusal |

- Settled rows stay: paid, waived, refused. **Open ones are deleted with the person**, as they were before this rule: unpaid dues
  and fines, match fees that wait for confirmation. No money of theirs is in the ledger, so no total moves. The fine itself stays as a request nobody is in.
- `payment_records.user_id` and `match_payments.user_id` can be null (migration 0071) and let go instead of cascading. `forgetPayer` clears the
  rest in the same transaction, also when an operator deletes a person. It finds the clubs through policies that read only with no user acting
  and `app.forget_user` naming the person (migration 0072); it writes inside one club at a time.
- The team sees "former member" among those who paid. The ledger shows no name. "Top contributors" lists members only.
- Two former members of one team are two rows that cannot be told apart by name; nothing links the rows of one of them to each other.
- **Not found by this:** a name that an admin typed where no member was chosen, in a category, or in the title of a collection or a match. The bank feed of
  a club's match deposits (`bank_transactions`) is between clubs and has no link to a person; its transfer text stays.

#### How

- Order: our database in one transaction, the photo, the person at Clerk. The transaction leaves a note (`account_deletions`: Clerk's id and the
  photo's key, no personal data). While it is there no session can make the account again, and `/account-problem` offers to finish what failed.
  Every step can be repeated. The note goes a day after the end, when no session can be alive.
- The same email can sign up again: it is a new person at Clerk and here.
- Locks (the user, their club members, their games by id) keep two last admins from leaving at the same moment.
- `games_guard` lets the organiser of a game change only here: no signed-in user, and `app.forget_user` names the old organiser.

## Security notes

- **Open redirect.** `redirect_url` is reduced to a path of this app on the server (`returnPath`); anything else is
  dropped before the page renders.
- **Enumeration.** Our page does not tell. Clerk's API does: "user enumeration protection" is off, so whoever asks it
  directly, or uses the sign-in and sign-up forms, learns whether an address is known. A person who measures answers can
  also tell, since a code that is sent takes one request more. Only the setting at Clerk closes this.
- **Rate limits** are Clerk's: 5 new attempts and 3 codes per 10 seconds from one address, and a lock after repeated failures. The three
  tries and the 30 seconds between codes on our page are for people, not a protection.
- **Sessions.** The way out is a full page load, so nothing of an earlier session stays in memory.
- **Logs.** The address is in no URL. Of a deletion that fails only the name of the error is logged; Clerk's errors can carry data.
- **Taking over an account.** Changing the email, the password or Google needs a proof at Clerk not older than ten minutes, so an open
  session alone is not enough. A row here is linked by email only to an address Clerk has verified, and never when another Clerk user
  has it. If Clerk no longer knows that other user, the address is not given away either.
- **Deleting somebody else.** The actions take no id: whose account it is comes from the session. The server checks the age of the proof itself.
- **Email of another account.** The check answers only for an address the person has just proved to control.
- **The tests' stand-in** answers only with test sign-in on, which is off as soon as Clerk is configured. Its cookies are signed.

## Not now

- **Second factor, passkeys, phone:** off at Clerk. Each needs its own way to recover an account first. A second factor
  that is there already is handled.
- **Other social sign-ins:** Google covers the need; each one more is another way to lose or link an account.
- **Webhooks from Clerk:** they need a new secret and a public endpoint.

## Consequences

- Clerk's changes to its resources can break this page. The compiler checks the types; the behaviour was tried with the real
  clerk-js 6.50.6 against a faked API, and is not part of CI. That trial found what the stand-in could not: a finished attempt is gone
  from Clerk's client in the answer that finishes it.
- The account page was tried the same way, with the real `@clerk/nextjs` on the server too. That trial found two buttons that worked before Clerk's
  script had loaded.
- A person deleted in Clerk's dashboard keeps their row here; signing up again with that email ends at `/account-problem`. Webhooks would close this.
- Not tried on the live instance: the real emails, Clerk's limits, and which factors a Google-only account gets.
