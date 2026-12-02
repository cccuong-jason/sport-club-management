# 0008. Files: Cloudflare R2 behind a storage interface

- Status: Accepted
- Date: 2026-12-03

## Context

Avatars were written to `public/uploads` on the server disk: lost on redeploy, not served by a
standalone build, impossible on serverless, and the extension came from the user's filename.

## Decision

- A small `Storage` interface in core: `put(key, bytes, contentType)`, `url(key)`, `delete(key)`.
- Production: Cloudflare R2 through its S3-compatible API (no egress fees; cheapest option that is
  easy to leave, since any S3 store can replace it).
- Local dev and tests: a filesystem adapter under `.data/uploads`, served by a route handler.
- Uploads are validated by sniffing content (magic bytes), not by filename; allow-list JPEG, PNG,
  WebP; size cap; keys are random (`avatars/<clubId|userId>/<uuid>.webp`).

## Consequences

- Switching provider is an adapter change. R2 credentials are env vars; without them the local
  adapter is used.
