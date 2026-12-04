# 0032. Venue inquiry agent over a personal Zalo account

- Status: Accepted
- Date: 2026-12-04

## Context

ADR 0028 built remote venue verification: inquiries, a reply interpreter and the
`operator_inquiry` observation path, with Zalo ZNS behind the `VenueMessenger` interface. The
owner decided on 4 Dec 2026 that ZNS (and a Zalo Official Account) is not available. Venue
inquiries will instead be done by an automated agent that chats with venues from the owner's
**personal** Zalo account. The owner is the only operator. There are no voice bots, and Zalo is
used only to verify venues, never to notify players (player channels and claim codes: ADR 0030).

Automating a personal account is against Zalo's terms of service. The owner accepts that risk.
This design keeps the account safe (few, slow, human-paced messages in daytime; it stops at the
first sign of a block) and the tone professional and sincere.

## Decision

### Shape

```
worker: zca-js session ──> ZaloTransport (port) ──> zaloPersonalMessenger (VenueMessenger)
          │  listener                                        ▲
          ▼                                                  │ claimed outbox row
  recordInboundMessage ──> agent_transcript         sendDueMessage (safety gate)
          │                                                  ▲
          ▼                                                  │
  processAgentTurns: reader (rules + LLM) ──> decideTurn (pure) ──> observations, draft reply
```

- **Transport** (`apps/worker/src/zalo/`): an adapter over [zca-js](https://github.com/RFS-ADRENO/zca-js)
  2.3.0 (MIT, exact pin; see `docs/third-party.md`). It finds a contact by phone number
  (`findUser`), shows the typing indicator, sends text and listens for messages on the
  websocket. It implements core's `ZaloTransport` port; core also ships `fakeZaloTransport` for
  tests. The session credentials (cookie, IMEI, user agent) come from a secret file or env and are
  never logged. A login CLI (`pnpm --filter @scm/worker zalo:login`) writes that file once from a
  QR scan.
- **Messenger.** `zaloPersonalMessenger` implements the existing `VenueMessenger` for the `zalo`
  channel. `OutboundMessage` gains an optional `text`: personal Zalo sends free text, and ZNS keeps
  using the template id. The messenger resolves the phone to a Zalo user id through
  `agent_contacts` (it looks up each number once), types for a time proportional to the length,
  sends the message and maps transport errors to `SendResult` codes.
- **Inquiries are reused.** A conversation works one `venue_inquiries` row with the new template
  id `venue_agent_conversation`. The opener moves it `draft -> sent`, the first venue message moves
  it to `replied`, and the conversation's end moves it to `closed_confirmed` or `wrong_number`.
  A conversation the owner ends before any answer was recorded moves it to the new terminal
  status `cancelled` (state-machine event `cancel`, allowed from every non-terminal status), and
  its task ends `not_applicable`. The 3-day reply SLA, retries, the task hold and the unreachable
  counter of ADR 0028 apply unchanged. `processInquiryReplies` skips agent inquiries, because the
  agent reads them turn by turn, and the ADR 0028 dispatcher skips venues with an open agent
  conversation.
- **Re-contact cooldown.** A venue the agent has had a conversation with is not planned or
  started again for `inquiry.cooldownDays` (30) after that conversation began, whatever its end
  (completed, no reply, closed or discarded by the owner). Retries of the same task after no
  reply (ADR 0028 attempts, with the follow-up greeting) are not affected.
- **Observations are reused.** Every answered fact becomes an `operator_inquiry` observation with
  `sourceRef = venue_inquiry:<id>` (linked in `verification_evidence`). The transcript entry ids of
  the venue messages that stated it are linked in `agent_fact_evidence`.

### Conversation agent (pure, `packages/core/src/inquiry-agent/domain`)

- **Slots.** The agent asks about five things, in this order: `operating` (still open?),
  `pitch_types`, `prices` (per hour, by time band), `opening_hours`, and `booking_contact`. Each
  slot is `open`, `asked`, `answered` or `declined`. A slot asked twice without an answer is
  dropped. A reply that answers slots the agent has not asked yet fills them, so later questions
  adapt to what was already said.
- **Turns.** `decideAgentTurn(state, reading)` returns the next state, the facts to record, at most one
  reply and an optional hand-off. It asks at most 2 questions per message and uses at most 4
  question turns.
  - A closed venue gets a thank-you and the conversation ends.
  - Acknowledgements ("ok", "wait a moment") get no reply.
  - Once every slot is settled, a thank-you ends the conversation.
  - Only answers that pass the observation schema settle a slot: a value the normalizers could
    not turn into the contract shape is dropped before the turn is decided, so the slot stays
    asked (and a turn with nothing valid goes to the owner as `unclear`).
  - Facts a venue states while the owner is in control, or after the conversation completed,
    are still recorded, and their slots count as answered.
- **Never invents.** Outgoing text is always rendered from the message catalog
  (`packages/core/config/inquiry-agent-messages.vi.json`). Params are only the brand name and the
  venue's name. The LLM reads replies but never writes what is sent, so the agent cannot state a
  fact, make a promise or talk about money. Copy is versioned (`catalogVersion`), and every message
  records the fragment keys, the variant and the version that produced it. Variants rotate
  deterministically per conversation, so the wording does not repeat word for word across venues.
  An English twin file exists for review, and a test keeps the keys, variant counts and
  placeholders the same in both files.
- **Off-script.** These intents get a polite template reply and are handed to the owner
  (`needs_human`), after which the agent sends nothing until the owner resumes it:
  - "who are you" (the reply says honestly that the message comes from our system, and that the
    account owner will answer in person);
  - a complaint;
  - a sales pitch;
  - money, a booking or a deal;
  - any other question.
  An unclear reply is handed off without a reply.
- **Opt-out.** A "stop" or "don't message me" intent sends one short acknowledgement and records
  the venue in `venue_contact_optouts`. That record is permanent (insert-only). From then on every
  send path refuses the venue with `venue_do_not_contact`: the agent, owner drafts, the ADR 0028
  dispatcher and the planner. Opt-out is detected by rules first (folded phrases in
  `inquiry-agent-rules.vi.json`) and by the LLM. Either one is enough.
- **Wrong number** gets one apology. The inquiry becomes `wrong_number` (ADR 0028 counts it
  against the contact).
- **Owner messages typed on the phone** show up in the listener as self messages. They are logged
  as `owner` turns and switch the conversation to owner control (`taken_over`), so the agent never
  talks over the owner.

### Reader (LLM step)

- `packages/crawler/src/extract/conversation.ts` uses the existing Anthropic setup with
  `claude-haiku-5-5` and structured output. Its prompt file is versioned
  (`conversation-prompt-v1.ts`). The reader returns:
  - one intent;
  - the facts as written (prices, hours, pitch sizes, phone numbers, status);
  - the slots the venue declined to answer.
- The worker maps facts through the crawler's normalizers (the same ones crawled pages use), and
  the contract validates the result. Venue text is untrusted. The prompt treats it as data, and
  nothing the model returns is ever sent.
- Rules always run first: opt-out, wrong number, open and closed phrases. Without
  `ANTHROPIC_API_KEY`, the rules reader alone decides, and anything it cannot read is handed off.
  A model outage leaves the turn unread so it is retried later. An outage is never treated as
  unclear.

### Worker runtime (`apps/worker/src/inquiry-agent.ts`)

- Off unless `INQUIRY_AGENT=true` and credentials are present; then one worker owns the session.
  Missing or refused credentials leave the agent off with a logged code
  (`zalo_credentials_missing`, `zalo_credentials_invalid`, `zalo_credentials_file_permissions`,
  `zalo_login_failed`) and the rest of the worker runs on. A credentials file readable by group or
  others is refused.
- One tick a minute, run by the scheduler (ADR 0031) as the job `inquiry_agent_tick`: sweep,
  start conversations, read turns, send what is due. The job's lease keeps ticks from
  overlapping. A failing step is logged by code and does not stop the others; the run then
  fails with `steps_failed`, which `GET /health/jobs` shows. The job is disabled unless
  `INQUIRY_AGENT=true`, and a worker whose session did not open registers it as disabled
  (it has no handler), so health never reports a switched-off agent as late.
- The listener handles messages one at a time in arrival order. Only 1:1 text messages are
  passed on; groups, stickers and media are dropped. Log lines carry outcomes only, never text,
  user ids or phone numbers. A listener closed with 3000 (duplicate connection) or 3003 (kicked)
  pauses the transport as `auth_expired` until the owner logs in again and resumes.
- The personal messenger is built only here. The ADR 0028 tick keeps its ZNS messenger, and
  `zaloPersonalMessenger` refuses any message without `text` (`messenger_not_configured`), so a
  template message can never go out through the personal account.
- zca-js errors are classified by `config/zalo-transport-errors.json`: provider code 216 is
  "not found" (verified in the library source), HTTP 429 is a rate limit, HTTP 401/403 and
  session messages are an expired session, and everything else is transient. Only the kind and
  a provider code are kept; provider messages are dropped.

### Account safety (configurable, `DEFAULT_INQUIRY_AGENT_CONFIG`)

| Rule | Starting value |
| --- | --- |
| Send window, Asia/Ho_Chi_Minh | 08:00-20:30 (a reply drafted at 20:29 waits for 08:00) |
| New contacts | 15 per local day, 4 per rolling hour |
| All messages | 20 per rolling hour |
| Warm-up from `account_started_at` | days 0-2: 3/day, 1/hour, 8 msgs/hour; days 3-6: 6, 2, 12; days 7-13: 10, 3, 16; then the caps above |
| Unanswered messages per venue | at most 2 (counted across conversations, since the venue's last message) |
| Reply delay | 30-150 s after the venue's message, jittered |
| Gap between any two sends | 45 s minimum, plus up to 50% jitter |
| Gap between two new contacts | 10 min minimum, plus up to 50% jitter |
| Typing time | text length / 6 chars per s, 1.5-20 s, plus or minus 25% |

- **Gate.** `evaluateSend` is a pure function: given the settings, the counts and the clock, it
  answers `allowed` or a reason with a retry time. The sender holds the `agent_settings` row lock
  while it checks and claims, so two workers cannot both pass the gate.
- **Errors.** A transport error that looks like a block, a rate limit or a lost session pauses the
  whole transport:
  - `blocked` and `auth_expired` stay paused until the owner resumes.
  - `rate_limited` backs off for 1 h x 2^n, up to 24 h.
  - Three transient errors in a row pause it for 15 min x 2^n.
  - A message is retried at most 5 times. After that it fails and the conversation goes to the
    owner.
  - A send left in `sending` for 10 minutes (the worker died mid-send) is marked `failed` and handed
    off. It is never resent, because a duplicate is worse than a gap.
- **Kill switch.** `agent_settings.paused` in the database (API: pause all), and the env flag
  `INQUIRY_AGENT_KILL_SWITCH=true`, which the gate checks before anything else.

### Owner controls

- **Modes.** `draft_only` is the default until the owner changes it: the agent drafts and the owner
  approves. In `auto`, approved drafts are sent within the caps.
- **API** (operator token, `/internal/inquiry-agent/...`):
  - get and update settings (mode, warm-up start);
  - pause all and resume;
  - list conversations and get one with its transcript;
  - approve a draft, optionally with edited text (it is then sent by the throttled sender, never
    directly);
  - discard a draft;
  - queue an owner-written message;
  - take over a conversation, resume the agent, and close a conversation.
- **Close and discard.** Closing keeps every recorded answer: with answers the inquiry ends
  `closed_confirmed`, without any it ends `cancelled`. Discarding the first message before
  anything was sent closes the conversation the same way.
- **Owner messages after the end.** A finished conversation stays the thread with the venue
  (its replies are still recorded), so the owner may still write in it, within the caps. Refused:
  a venue that opted out (`venue_do_not_contact`) and a wrong number
  (`agent_conversation_not_open`).
- Every approval passes the same safety gate. An approval only queues a message; nothing bypasses
  the caps.

## Data model

Every table is **global venue data, not club-owned** (ADR 0015): no `club_id`, not in
`CLUB_OWNED_TABLES`. Only `scm_venue_writer` has grants, RLS is enabled and forced, and `scm_app`
has nothing. Keys are UUIDv7. Enumerations are `text` + CHECK built from the contract's Zod enums,
and a test checks the migration against the enums.

| Table | Kind | Purpose | Key constraints |
| --- | --- | --- | --- |
| `agent_settings` | state (one row per transport) | Mode, pause and kill switch, backoff, warm-up start, last send | PK `transport`. CHECK: paused has a reason. Seeded `('zalo_personal', 'draft_only')` by the migration. |
| `agent_contacts` | state | Phone to Zalo user id, looked up once; when we first messaged it | Unique `(transport, phone)`, partial unique `(transport, provider_user_id)`. CHECK: E.164 phone; `found` has a user id. Index `(transport, first_contacted_at)` for the new-contact caps. |
| `agent_conversations` | state (projection of the transcript) | One per agent inquiry: status, controller, slots, hand-off reason | Unique `inquiry_id`. Partial unique `(venue_id) where status in (active, needs_human)`: one open conversation per venue. CHECK: `needs_human` has a reason; slots JSON is an object. Index `(contact_phone, created_at)` for inbound mapping, `(status, updated_at)` for the owner's list. |
| `agent_outbox` | state | Drafts and queued messages | Partial unique `(conversation_id) where status in (draft, approved, sending)`: one pending message per conversation (a newer agent draft supersedes the older one). CHECK: sent rows have `sent_at` and a provider id; text is 1-2000 chars. Index `(not_before) where status = approved` for the sender. |
| `agent_transcript` | append-only | Every message (venue, agent, owner) and every control action (draft, approve, edit, block, hand-off, takeover, mode, pause) | Partial unique `idempotency_key`: replays of an inbound message, of a reading and of a send are recorded once. CHECK: conversation-scoped kinds have a conversation, transport-wide kinds do not. Indexes `(conversation_id, occurred_at)`, `(venue_id, occurred_at)` (unanswered count), `(kind, occurred_at)` (hourly message cap). SELECT and INSERT only. |
| `agent_fact_evidence` | append-only | Observation to the venue message(s) that stated it | PK `(observation_id, transcript_id)`. SELECT and INSERT only. |
| `venue_contact_optouts` | append-only, permanent | Venues that asked not to be contacted | PK `venue_id`. SELECT and INSERT only, so an opt-out cannot be undone by the application. |

- **Changes to existing objects.** `InquiryTemplateId` gains `venue_agent_conversation` (not
  accepted by the ADR 0028 create-inquiry API) and `InquiryStatus` gains `cancelled`. Migration
  0025 replaces the CHECKs `venue_inquiries_template_ck` and `venue_inquiries_status_ck` with
  ones that include the new values. The scheduler's `JobName` gains `inquiry_agent_tick`, so
  0025 also replaces `scheduled_jobs_job_ck` and `job_runs_job_ck`. `OutboundMessage.text` is optional and has no schema change.
  The ADR 0028 planner and dispatcher skip opted-out venues, and the planner skips venues inside
  the agent's re-contact cooldown.
- **Migrations.** 0025 holds the tables, CHECKs and indexes, and 0026 the grants, RLS and the seed
  row. Both are additive and forward-only. The drift test compares them with the Drizzle schema.
- **Transcript text.** The transcript stores message text. That is the audit trail the owner asked
  for, and the text is a business conversation with a venue's public contact. Messages from Zalo
  users who are not agent contacts are never stored: the listener drops them before the database.
  Contact display names are not stored.
- **Concurrency.**
  - Inbound replays are de-duplicated by `in:<transport>:<provider message id>`.
  - Each venue message is read once (`read:<transcript id>` on the reading entry, under the
    conversation row lock).
  - A send is claimed with `for update skip locked`, while the settings row is locked, and is
    marked `sending` before the provider call.
  - A turn whose reply would replace a message that is being sent fails inside its transaction
    and is read again on the next run.

## Consequences

- Venue verification works without ZNS and without an Official Account, at a pace a person could
  plausibly keep.
- Everything that goes out is reviewable. In `draft_only` mode nothing leaves without the owner,
  and every message, approval and edit is in the append-only transcript.
- The account can still be restricted by Zalo; the caps lower the risk but cannot remove it. A
  block pauses everything until the owner looks at it.

**Owner actions:**

- Run `pnpm --filter @scm/worker zalo:login` on a trusted machine. Scan the QR code with the
  personal account and keep the written credentials file as a secret (mode 0600). Set
  `ZALO_PERSONAL_CREDENTIALS_FILE` (or `ZALO_PERSONAL_IMEI`, `ZALO_PERSONAL_COOKIE`,
  `ZALO_PERSONAL_USER_AGENT`) and `INQUIRY_AGENT=true` on exactly one worker. A second
  session with the same cookie kicks the first one, and the agent pauses.
- `ANTHROPIC_API_KEY` enables the model reader; without it only the rules read replies and
  most free-text answers go to the owner.
- `INQUIRY_AGENT_KILL_SWITCH=true` on the worker (and the API, to show it) stops all starts and
  sends at once.
- Set `account_started_at` (warm-up) if the account is new to this kind of use.
- Read the drafts for a while in `draft_only`, then switch to `auto` when the tone is right.

**Open questions:**

- Should the greeting say up front that the message is automated? For now it says who we are and
  why we ask. It never claims to be a person, and the "who are you" reply says the message comes
  from our system.
- Today "not on Zalo" counts as a wrong number (ADR 0028 semantics), which raises the
  unreachable counter. A venue without Zalo may still answer calls.
- Claim codes (ADR 0028) do not go through the personal account: they go by SMS (ADR 0030),
  and `zaloPersonalMessenger` refuses any message without agent text.
- The Zalo error codes that mean "blocked" or "rate limited" are not documented, so
  `zalo-transport-errors.json` lists none: any unknown code is transient, and three in a row
  pause the transport. `send_failed` transcript entries carry the code, so real codes can be
  added once they are seen.
- The listener only sees messages while the worker runs. Venue messages sent while it was down
  are not fetched back (zca-js can request old messages; not used yet).

**Follow-ups:**

- An owner UI for conversations and drafts (API only for now).
- Notify the owner (web push or email, ADR 0029) when a conversation needs a human.
