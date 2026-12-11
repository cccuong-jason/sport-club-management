# 0050. Ingress without a domain: edge Workers through Workers VPC

- Status: Accepted (owner decision of 11 Dec 2026: no domain yet, no Tailscale; details delegated
  to Claude)
- Date: 2026-12-11
- Amends: [0049](0049-self-host-on-the-owners-machine.md) (the tunnel's public host names become
  one of two ingress modes)

## Context

ADR 0049 put the self-hosted stack behind a Cloudflare tunnel whose public host names (the site
and `api.` on the owner's domain) are the only way in. The owner has no domain yet and does not
want Tailscale Funnel. The machine must still open no inbound port. Cloudflare's Workers VPC
(open beta, free during the beta on every Workers plan) lets a Worker reach a service behind a
tunnel through a binding (`vpc_services`), without any public host name on the tunnel. A
Worker gets a free `<name>.<subdomain>.workers.dev` URL. Workers Free allows 100,000 requests
a day per account and 10 ms CPU per request.

## Decision

### Two ingress modes, one tunnel

`INGRESS` in the deploy directory's `.env`, set by `selfhost/install.sh --ingress`:

- `workers-vpc` (default): the tunnel has no public host name. Two VPC services on it point at
  `web` (http port 3000) and `api` (http port 4000); cloudflared resolves those names with its
  container's resolver, Docker's DNS. Two edge Workers on workers.dev, each bound to one of them,
  are the public origins.
- `cloudflared-hostname` (once a domain exists): the tunnel's public host names route `<site>`
  and `api.<site>` straight to the services, as in ADR 0049. The Workers are not involved.

The compose stack is the same in both modes (cloudflared always runs); only Cloudflare's side
and the public URLs differ. Both modes can be live at once, which makes the move to a domain a
switch without downtime.

### Two Workers, not one routed by path

`apps/edge` (package `@scm/edge`) is one script deployed twice with wrangler environments:
`scm-web` (binding to web:3000, 6 MiB body cap) and `scm-api` (binding to api:4000, 1 MiB).
One Worker routing by path would have to give the API a prefix: the web app already owns
`/api/*` (revalidate, push, notifications), so the API's paths would be rewritten and differ
from the hostname mode, and every client would carry a mode-specific base path. Two Workers
keep the paths identical in both modes (only the origins change), keep each Worker to one
binding with no routing logic (CPU), and mirror the `<site>` / `api.<site>` split, so Clerk's
authorized parties, canonical URLs and the SMS callback base work the same way. The cost is a
second deployment of the same script; the request quota is per account either way.

### What the proxy does

The binding routes by the VPC service's configuration only: the request URL's host becomes the
Host header, its port is ignored. The Worker therefore sends the public host
(`http://scm-web.<sub>.workers.dev/<path>`), so Next.js sees the Host and Origin the browser
sent (server actions compare them) and builds redirects for the public host; a Location of
`http://<public host>/...` is turned into https. It also:

- sets `X-Forwarded-Host`, `X-Forwarded-Proto: https`, and `X-Forwarded-For` / `X-Real-IP`
  from `CF-Connecting-IP` only, after dropping every client-sent forwarding header (the API's
  rate limiter keys on the first `X-Forwarded-For` entry);
- strips hop-by-hop headers (RFC 9110 7.6.1 and those `Connection` names) both ways;
- streams bodies both ways untouched; a body without `Content-Length` passes through a counting
  stream; over the cap it answers 413 (problem+json on the API);
- refuses `Upgrade` (no WebSocket in the apps) with 501, and answers 502 when the tunnel or the
  service is down;
- marks a response `private, no-store` when the request carried `Authorization` or a cookie
  (static `/_next/static/` files excepted) or the response sets a cookie, unless the app said
  private or no-store already. The Workers never use the Cache API and workers.dev does not
  cache Worker responses;
- does nothing else per request: no body parsing, no logging of its own, a few header copies,
  well under the 10 ms CPU of the free plan.

### Deploy and configuration

`pnpm --filter @scm/edge run deploy` (with `EDGE_WEB_VPC_SERVICE_ID` and
`EDGE_API_VPC_SERVICE_ID`) fills the service ids into `wrangler.jsonc`, runs the pinned
`wrangler@4.173.1` (not a workspace dependency) for both environments, and deletes the generated
file. CI never deploys: its `edge` job type-checks, lints and tests the Worker (fake binding),
and the Images workflow's self-host smoke runs the same proxy code inside the compose network
against the live web and API, with the binding emulated (connection to the service, URL host as
Host header).

`install.sh` owns the public URLs: `--workers-subdomain <sub>` gives
`https://scm-web.<sub>.workers.dev` and `https://scm-api.<sub>.workers.dev`; `--web-url` (and
`--api-url`, default `api.<site>`) for the hostname mode. From these two origins it sets
`NEXT_PUBLIC_APP_URL`, the first entry of `CLERK_AUTHORIZED_PARTIES` and
`SMS_CALLBACK_BASE_URL`. The API has no CORS layer to configure: browsers never call it (the web
app's server code uses `@scm/core` directly), and its mobile clients are not browsers.

Also from this change: the compose project is `scm-prod` (`COMPOSE_PROJECT_NAME`, set by the
installer) and no service has a `container_name`, because other stacks (a Postgres, MinIO,
Redpanda) share the Docker host; the self-host stack binds no host port in either mode.

## Consequences

- **No domain needed today**, and nothing reaches the services except the two Workers.
- **Beta dependency:** Workers VPC may change before general availability; the hostname mode is
  the fallback and needs only a domain.
- **Daily request cap:** 100,000 requests a day on Workers Free, static files included (no edge
  cache on workers.dev). Several requests per page view leave room for a small closed group;
  the domain (or Workers Paid) is the way out.
- **Clerk:** a production instance needs a domain the owner controls, so the workers.dev phase
  uses a development instance; its users do not carry over to production.
- **workers.dev URLs are temporary:** links, the sitemap and mobile clients change origin with
  the move to a domain.
- **Not verified against Cloudflare in CI:** the binding is emulated there. The first real
  deploy checks that cloudflared resolves the compose names (fallback: `--resolver-ips
  127.0.0.11`) and that QUIC (outbound UDP 7844) gets out of the network.

## Alternatives considered

- **Tailscale Funnel:** declined by the owner.
- **A quick tunnel (`trycloudflare.com`):** a random URL that changes on every restart, no
  uptime guarantee; not for production.
- **One Worker with path routing:** see above.
- **A public host name of the tunnel on a free subdomain service:** the domain must be a zone on
  Cloudflare; free subdomain providers cannot be added as zones reliably.
