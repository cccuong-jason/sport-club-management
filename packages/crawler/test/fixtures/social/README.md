# Social fixtures (ADR 0033)

Recorded page shapes for the Facebook and TikTok parsers and the stop-page detector, rebuilt
by hand so that nothing in them comes from a real person:

- Every person is synthetic: posters, commenters and account owners have made-up names,
  profile ids (`profile.php?id=100001111`...) and handles. Venue names, phone numbers
  (`0901 234 567` style), addresses, post ids and group ids (`1234567890`) are invented too.
- The markup keeps only the structure the parsers depend on (`role="article"`, the message
  container `data-ad-preview="message"`, `abbr[data-utime]`, the TikTok rehydration script);
  class names, tracking attributes, scripts and images were removed.
- Vietnamese text is written as numeric HTML entities (and `\u` escapes inside JSON), so the
  files stay ASCII and the repository's no-Vietnamese check passes. The parsers see the decoded
  text, as they would on the real page.
- Each person-related element (author link, avatar, comment) is present on purpose: the tests
  prove none of it reaches a snapshot, a candidate or a log line.

| File                     | What it is                                                       |
| ------------------------ | ---------------------------------------------------------------- |
| `fb-page-about.html`     | A venue Page's About tab: address, phone, opening hours.         |
| `fb-page-posts.html`     | The same Page's posts, one with a comment by a private person.   |
| `fb-group-feed.html`     | A public group feed with venue posts and personal posts.         |
| `fb-group-joinwall.html` | A group the account cannot read (join button, no feed).          |
| `fb-checkpoint.html`     | Security checkpoint page.                                        |
| `fb-login.html`          | Login wall (session expired).                                    |
| `fb-blocked.html`        | "You are temporarily blocked" rate-limit page.                   |
| `fb-captcha.html`        | CAPTCHA challenge.                                               |
| `tiktok-profile.html`    | A venue's public profile with video captions and on-screen text. |
| `tiktok-search.html`     | Search results mixing venue accounts and private accounts.       |
| `tiktok-captcha.html`    | TikTok's slider verification page.                               |

Updating a fixture: never paste a live page. Copy the structure, replace every name, id,
handle, number and text with synthetic values, and run `pnpm --filter @scm/crawler test`.
