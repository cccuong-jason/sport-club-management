# 0082. Push to the mobile app

- Status: Proposed
- Date: 2027-01-02
- Amends: [0029](0029-domain-events-and-notification-delivery.md) (channels), [0030](0030-player-channels-webpush-sms.md) (what
  counts as push), [0013](0013-english-only-code.md) (one more file with Vietnamese), all by addition

## Context

The mobile app needs push messages. The pipeline of ADR 0029 and 0030 has three outbound channels, and its push channel
is for browsers: an endpoint with keys, and a message that the service worker turns into text. An installed app has one
opaque token, and Android shows a message without running the app, so the text must be finished when it is sent.

## Decision

- **A channel of its own, `mobile_push`, with the same rules as `web_push`**: primary for every message, same urgency,
  lifetime, quiet hours, digest and limits. Somebody with a browser and the app gets both. Either one counts as push for
  the SMS fallback. It has its own preference, on for whoever never chose, also for somebody who switched web push off.
- **Devices** (`mobile_devices`): one row per token. Registering again is the same device, seen later. A token somebody
  else registered moves to the caller under a new id. Row security lets exactly that happen: the caller presents the
  token, and only the row with that token is visible to them (`app_device_token()`). At most 10 devices a person; one
  more forgets the one unused longest. A device not seen for 60 days is deleted by the minute sweep. Deleting the
  account deletes them, and the data export lists them without the token.
- **FCM HTTP v1 over `fetch`**, no SDK. The service account is the JSON in `FCM_SERVICE_ACCOUNT_JSON`. Without it, or
  with a broken one, sends answer `channel_not_configured` and everything else keeps running. One access token is shared
  and renewed a minute before it ends. `UNREGISTERED` deletes the device. `INVALID_ARGUMENT` does so only when FCM says
  it is about the token. Errors of the project or the key never delete a device. 429, 5xx and network errors take the
  normal retry with `Retry-After`.
- **iOS devices are stored, not sent to**, until there is an APNs account. They do not count as push meanwhile, so a
  critical message to somebody with only an iPhone goes out by SMS at once instead of after a wait for nothing.
- **Lock-screen texts on the server**: `packages/core/config/push-messages.{vi,en}.json`, written in the language of each
  device. Only an allowlist of values reaches a text: venue, opponent, times, score and the like. No amount, payment
  reference, contact or name of a player. A name with a phone number or link in it, a missing value or an unknown
  message gives a neutral text. The Vietnamese file is the second exception to ADR 0013 after the one of ADR 0032, for
  the same reason: no client renders this text.
- **Data** beside the text: `type` (the message key), `notificationId`, and `gameId` or `clubId` when there is one. The
  Android notification channel is `games`. No data key is ever named `body`, which the app's push library parses in its own way.
- **Sign-out**: the app deletes the FCM token on the phone and does not call `DELETE`. The row stays until the next send,
  which FCM answers with `UNREGISTERED`, or until it is 60 days old.
- **A push never outlives its message.** The lifetime given to a push service had a floor of 60 seconds, so an offer of
  a place could still arrive up to a minute after `confirmBy`. The floor is gone, for web push too.

## Consequences

- `NotificationPreferences` has a new value of `channel`. A client with an older copy of the contract would refuse the
  whole answer. Neither the web app nor the mobile app reads that route today, so the value is added as it is; the
  contract now says that clients skip channels they do not know. The app must take this contract version before it
  starts to read preferences.
- Android shows a message in the background without telling the app, so the app can send a receipt only when it is open
  or tapped. Until then the SMS fallback of a critical club message still goes out after its wait.
- The worker needs the service account before the app registers devices. Otherwise a critical message first waits for a
  push that cannot be sent.
- Between a sign-out and the next send the row still counts as push, so the first critical message after it goes out by
  SMS only after the usual wait.
- A new message key needs a text in both files; a test fails without one.
- Somebody without a club gets pushes about games but has no API route to list them (`/v1/clubs/{clubId}/notifications`
  needs a membership). Not solved here.

## Alternatives considered

- **`firebase-admin`:** a large dependency tree for one signed request and one POST.
- **Data-only messages, text written by the app:** keeps texts in the client, but Android may not wake the app, and a
  force-stopped app shows nothing.
- **Tokens as a kind of `push_subscriptions`:** other columns, other expiry and another owner rule in one table.
