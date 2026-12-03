# 0020. LLM extraction: raw strings from the model, deterministic normalizers, cost guard

- Status: Accepted
- Date: 2026-12-03

## Context

Venue websites, posts and price boards (often images) state prices, hours and phone numbers in
free Vietnamese text: "650k/h", "6tr5" per month, "T2-T6 17h-22h". The contract wants integer VND
per hour or per match, `HH:MM` times, day numbers and E.164 phones. LLM calls cost money, and a
wrong conversion must be a bug we can test, not model variance.

## Decision

- **Interface.** `Extractor { id, availability(), estimateTokens(input), extract(input) }`.
  Implementations: `anthropicExtractor` (Claude Haiku 5.5, `claude-haiku-5-5`) and
  `rulesExtractor` (no model: title, phones and price lines the normalizers can read alone, at
  confidence 0.3). The worker uses the LLM extractor when `ANTHROPIC_API_KEY` is set, otherwise
  the rules extractor. The LLM extractor without a key reports `extractor_not_configured`.
- **Division of labour.** The model copies what the page says into a structured shape
  (`ExtractedPage`: venues, price rows split into pitch/days/time/amount strings, opening hours,
  status notice, post date). It never converts. Deterministic normalizers in
  `src/normalize` turn those strings into contract values, and the contract's observation
  schemas validate the result; an invalid observation is dropped and counted, not guessed.
  Monthly and yearly prices are recognised and dropped (the contract has hour and match only).
- **Structured output.** `messages.parse` with `output_config.format = zodOutputFormat(ExtractedPage)`
  and `effort: 'low'`; the parsed output is validated again on our side. Price-board images found
  on a page are sent as base64 image blocks (JPEG/PNG/WebP, at most `maxImagesForLlm` per page,
  size-capped when fetched).
- **Versioning.** The prompt lives in `src/extract/prompt-v1.ts` and is never edited after
  release; a change is a new file. The extractor id `llm-haiku-5.5@prompt-v1` is written on every
  observation, together with the snapshot key it came from (`evidenceKey`).
- **Cost guard.** Per run: a page budget (`CRAWL_MAX_PAGES_PER_RUN`, default 500) and an LLM
  token budget (`CRAWL_MAX_LLM_TOKENS_PER_RUN`, default 300 000). Before a call the extractor's
  upper bound (prompt + page text / 3 + 1 600 per image + max output tokens) is reserved in SQL;
  a call that does not fit is skipped with `budget_tokens` and the run ends `stopped` with that
  reason. After the call, real usage replaces the reservation, also when the call failed
  (refusal, truncation). Page text is cut at 30 000 characters and the cut is counted
  (`input_truncated`).
- **Errors.** Rate limit -> `llm_rate_limited` and overload/5xx/connection -> `llm_unavailable`
  (both retried by the queue); auth -> `llm_auth`; bad request -> `llm_rejected`; refusal ->
  `llm_refused`; max tokens -> `llm_truncated`; schema mismatch -> `llm_invalid_output`.
  The key is never logged or put in a message.
- **Tests** replay a recorded Messages API response through the SDK's `fetch` option and check
  the request (model, schema, image blocks, no key in URL or body). The fixture is hand-built in
  the API's response shape; no key was used to record it.

## Consequences

- Haiku is the cheap default; the model is configurable (`ANTHROPIC_MODEL`) and its tag becomes
  part of the extractor id, so results from different models stay distinguishable.
- Status signals (closure, transfer, liquidation) are detected deterministically from the notice
  the model copied and, for single-venue pages, the page text (`src/signals.ts`), as
  low-confidence (0.3) status observations dated by the post date.
