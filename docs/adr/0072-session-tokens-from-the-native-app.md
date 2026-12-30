# 0072. Session tokens from the native app

- Status: Accepted (owner task of 31 Dec 2026)
- Date: 2026-12-31
- Builds on: [0041](0041-result-disputes-phone-verification-api-sign-up.md) (the API signs people up from a session token),
  [0050](0050-ingress-without-a-domain-workers-vpc.md) (the installer sets `CLERK_AUTHORIZED_PARTIES`)

## Context

A Clerk session token made in a browser names the page's origin in its `azp` claim. `CLERK_AUTHORIZED_PARTIES` lists the origins the API
accepts, and the self-hosted installer always sets it. A native app has no origin, so its token is expected to have no `azp`.

`verifyToken` of `@clerk/backend` 3.34.0 refuses such a token as soon as a list is given: `if (!azp || !authorizedParties.includes(azp)) throw`.
`apps/api/test/session-token.test.ts` shows it with a signed token. The native app could never sign in to our API.

## Decision

`clerkTokenVerifier` no longer hands the list to Clerk. Clerk's code checks the signature against our instance's keys, the token's kind,
its expiry and its start, as before. Then we check `azp` ourselves, when there is a list:

| `azp` | Answer |
| --- | --- |
| absent | accepted |
| on the list | accepted |
| not on the list, empty, `null`, or not a string | 401 |

An empty list still means that no origin is checked. Entries may now have spaces around them.

## Why this is safe

- **What the claim is for.** A browser sends cookies by itself, also when another page causes the request, and a sibling subdomain can
  plant one. `azp` lets a server see that a session cookie was made for another origin. An `Authorization` header is never sent by the browser on its
  own: whoever sends it already has the token.
- **The API has no cookie sessions.** `bearer()` reads the `Authorization` header and nothing else, so a cookie gains nothing. A test sends a
  valid token without `azp` as Clerk's `__session` cookie and gets 401.
- **No CORS headers.** Neither the API, the edge Worker nor Caddy sends any, so a page of another origin can neither send an
  `Authorization` header to the API nor read an answer. A test keeps it that way.
- **`azp` cannot be taken off.** It is inside the signature. A token stolen from a page of an origin off the list still has it and is refused.
- **What is given up.** A token our Clerk instance signed without `azp` is accepted wherever it came from: the native app, a server calling
  Clerk, or a JWT template (Clerk's `verifyToken` accepts those too, and did before with a listed `azp`). We have no template; one made
  for another service later must not be given to a party that should not be able to act as the person in our API.

## Who changes

| Place | Verifies tokens | Changes |
| --- | --- | --- |
| `apps/api` | `clerkTokenVerifier`, the only caller of `verifyToken` | yes |
| `apps/web` | `clerkMiddleware` of `@clerk/nextjs`: cookies, and a bearer token if one is sent | no; it has never had a list |
| `apps/edge` | no, it passes headers on | no |
| `apps/worker` | no | no |

## Consequences

- The relaxed rule is for bearer tokens only. If the API ever reads a session from a cookie, that path must give `authorizedParties` to `verifyToken`.
- If CORS is ever opened, only the listed origins may be allowed.
- The issuer is not compared with a configured name, before or after this: the binding to our instance is the key set, fetched with our
  secret key.
- Not tried with a token of a real app: there is none yet. Should its token have an `azp`, that value goes on the list.
