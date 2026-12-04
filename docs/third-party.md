# Third-party components with special status

Most dependencies are ordinary, well-known packages pinned in `pnpm-lock.yaml`. This file lists
the ones that need a note: unofficial clients, terms-of-service risk, or licenses to keep an eye
on. Add an entry when a dependency of that kind comes in.

## zca-js (unofficial Zalo client), `apps/worker` only

| | |
| --- | --- |
| Package | [`zca-js`](https://github.com/RFS-ADRENO/zca-js), exact pin `2.3.0` (published 2026-11-14) |
| License | MIT |
| Used by | The inquiry agent's `zalo_personal` transport (ADR 0032): `apps/worker/src/zalo/zca.ts` (session), `apps/worker/src/zalo-login.ts` (QR login CLI) |
| Why | Zalo OA/ZNS is not available to us (owner decision, 4 Dec 2026); the agent chats from the owner's personal account. |
| Risk | Unofficial: automating a personal account is against Zalo's terms of service. The owner accepts this risk. The account-safety rules of ADR 0032 (send window, caps, warm-up, pause on block) limit it. The library talks to Zalo's web endpoints and can break when Zalo changes them. |
| Isolation | Only the worker depends on it; core sees the `ZaloTransport` port and tests use fakes. The library is loaded lazily, only when `INQUIRY_AGENT=true` and credentials exist. Its logging and update check are turned off. |
| Upgrade rule | Keep the exact pin. Before bumping, read the diff of `findUser`, `sendMessage`, `sendTypingEvent` and the listener, and rerun `apps/worker/test/zalo.test.ts` with the fixtures in `apps/worker/test/fixtures/zca/`. |

Runtime dependencies it brings in (versions as resolved in the lockfile when it was added):

| Package | Version | License |
| --- | --- | --- |
| `crypto-js` | 4.2.0 | MIT |
| `form-data` | 4.0.6 | MIT |
| `json-bigint` | 1.0.0 | MIT |
| `pako` | 2.2.0 | MIT AND Zlib |
| `semver` | 7.8.6 | ISC |
| `spark-md5` | 3.0.2 | WTFPL OR MIT (used under MIT) |
| `tough-cookie` | 5.1.2 | BSD-3-Clause |
| `ws` | 8.23.1 | MIT |

All are permissive. None is copyleft.
