# zca-js fixtures

Shapes of what zca-js 2.3.0 returns and emits, used by the zalo_personal transport tests
(ADR 0032). They are hand-built from the library's type definitions and source
(`dist/apis/findUser.js`, `dist/apis/sendMessage.d.ts`, `dist/models/Message.d.ts`,
`dist/utils.js` `handleZaloResponse`); no Zalo account was used to record them. Ids and
names are invented. When the owner runs the agent against the real account, replace them
with redacted captures (no names, no phone numbers, no cookies).
