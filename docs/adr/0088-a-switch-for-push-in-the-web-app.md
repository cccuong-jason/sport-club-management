# 0088. The bell is a person's inbox, and push is turned on per browser

- Status: Proposed (the owner asked for it on 2 Jan 2027; the built screens wait for the owner's look)
- Date: 2027-01-02
- Builds on: [0030](0030-player-channels-webpush-sms.md) (web push), [0083](0083-empty-states-and-the-offline-page.md) (the
  service worker, the empty bell), [0086](0086-one-inbox-for-a-person-and-a-reminder-before-a-game.md) (one inbox)

## Context

The bell showed the notifications of the active club, so somebody without a club saw an empty one. The server could send push
to a browser, but no screen let a person turn it on, and a tap on a push led nowhere.

## Decision

- **The bell shows the inbox of ADR 0086,** to everybody. A row opens its game, or the page of its club, which becomes the active
  one. Opening it marks it read. The club is named only to somebody who is in several.
- **A tap on a push** opens `/api/notifications/{id}/open`. The server decides where it leads, by the same function as the bell, so
  the service worker knows no routes. A GET that marks one's own notification read is accepted for that.
- **Push belongs to one browser.** The switch stands in the account's settings and as the one button of the empty bell.
  Its state is what the browser and the server say together: permission given, a subscription made with our current key, and that
  subscription registered for this person. After somebody else signs in on the device it is off for them.
- **The permission is asked for only by the tap,** and as its first step, because Safari refuses otherwise. Looking at a page never asks.
- **When it cannot be turned on there is no switch but a sentence:** blocked (where to allow it, in three versions: the browser's
  address bar, Safari on a Mac, the iPhone's settings), not supported, and Safari on an iPhone outside the home screen.
- **Turning it off** ends the subscription in the browser first, then deletes it at the server. If the server cannot be reached,
  what it still has reaches nobody, and the next send deletes it (410).
- **Signing out ends it too** (the owner's decision, 2 Jan 2027), from the avatar menu and from every sign-out of the account pages, just
  before the session goes. Browser and server are tried side by side, one is enough. A failure, or three seconds without an answer,
  does not hold up the sign-out.
- **The test** is `sendTestPush` of ADR 0030, with the same budget as the API's route: five in ten minutes, counted together. It goes
  to all of the person's browsers.
- **Keys:** the web server reads the three `VAPID_*` values of the API and the worker. Only the public one goes to a browser. Without all
  three there is no switch and no button.
- **A receipt no longer needs a club,** so a person without one confirms a push too.
- **Weight:** the bell in the frame holds the sign and the number only. The list and the switch are one chunk, loaded with the first tap or
  on the account page.
- **Style:** upright, as the owner chose on 2 Jan 2027: Saira 800, straight sides, 14px corners on controls and 24px on panels, the mobile app's sizes. In the bell's
  list and on the whole account page, so that no page mixes two styles. Other pages follow in their own change.

## Consequences

- New VAPID keys turn push off for everybody until they turn it on again: a subscription is bound to its key.
- A session that ends without a sign-out on this browser (it ran out, or another device ended it) leaves the subscription. A push then
  shows the product's name and no text, because the text needs a session.
- What kinds of messages arrive is not chosen here; the API has preferences per category, the web has no screen for them yet.

## Alternatives considered

- **Asking on the first visit:** people refuse, and a refusal can only be undone in the browser's settings.
- **The service worker building the address itself:** it would need the routes, and could not make the right club the active one.
