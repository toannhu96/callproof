# API feedback for the CoinMarketCap team

Dated findings from building Track Record. Each says how it was observed:
**live** means a real request was made; **docs** means it comes from reading the
published reference and has not been confirmed against a live response.

## Where the API got in the way

1. **`posts/top` documents `id` as optional, but the endpoint requires it.** (live, 2026-11-23)
   `GET /public-api/v1/content/posts/top` with no parameters returned HTTP 400:
   "Exactly one of `id`, `slug`, or `symbol` is required for this endpoint". The
   reference marks all three `required: false`. A feed across all coins, as on
   the Community home page, is therefore not available; we poll per coin.

2. **The Community post endpoints are not on the keyless surface, with no notice in the docs.** (live, 2026-11-23)
   `GET /public-api/v1/content/posts/latest?id=1` and `.../posts/top?id=1`
   returned error 1005, "An API Key is required for this call". The reference
   pages do not say which plans include these endpoints.

3. **The post schema omits what the Community page shows.** (docs)
   The page shows a Bullish/Bearish tag and the author's Influence Score on every
   post. The documented response has neither field. Without the tag, a consumer
   must infer direction from text.

4. **No stable author identifier.** (docs)
   `owner` documents only `nickname` and `avatar_url`. The page uses a separate
   handle in profile URLs (`/community/profile/<handle>/`). A renamed author
   cannot be followed, and nickname-to-handle mapping is guesswork.

5. **`post_time`, `like_count` and `comment_count` are typed as strings.** (docs)
   The format of `post_time` (ISO 8601, epoch seconds or epoch milliseconds) is
   not stated, so we parse all three.

6. **The shape of `community/trending/token` is not documented.** (docs)
   We extract coin ids defensively from whatever comes back.

7. **`POST /v1/dex/holders/list` uses camelCase parameters** (`tokenAddress`, `platform`, `tag`) while the rest of the API is snake_case. (live, 2026-11-22)

8. **Holder profit fields were empty for the largest holders.** (live, 2026-11-22)
   For PEPE on Ethereum, the first holders returned `avgBuyPriceUsd`,
   `realizedPnl` and `walletCreateTime` as null. The docs do not say when these
   are populated.

9. **The keyless tier throttles after a handful of calls.** (live, 2026-11-22)
   Error 1022 after roughly three requests in a short span, with no `Retry-After`.

10. **CMC AI coin insights are Enterprise-only.** (docs) This rules them out for most builders.

## What worked well

- **`fundingSource` on holder rows.** (live) 85 of the top 100 PEPE holders carried one. It makes wallet clustering possible without an indexer.
- **Index constituents with weights**, keyless, from `/v3/index/cmc20-latest`. (live)
- **`credit_count` on every response**, which makes a per-request receipt and a credit budget straightforward. (docs)
- **0-credit Community endpoints.** (docs) Polling them every five minutes costs nothing.
- **Stable `data-test` hooks on the Community page** (`post-item`, `post-handle`, `post-coin`). (live, 2026-11-24) They are what makes a small, robust extension possible.

## To add after the Phase 0 probe

Results of `pnpm probe` with a real key: which of the findings marked **docs**
hold against live responses, how far `last_score` pages back, and which
endpoints the hackathon Startup tier refuses.
