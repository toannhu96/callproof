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

11. **An expired plan answers HTTP 402 with `error_code` sometimes a number, sometimes a string.** (live, 2026-11-26)
    With the same key, `posts/latest` returned `"error_code": 1004` and
    `quotes/latest` returned `"error_code": "1004"`, both with "Your API Key's
    subscription plan has expired." Consumers must compare as strings.

12. **`/v1/key/info` returns HTTP 200 and full plan details for an expired key.** (live, 2026-11-26)
    The only sign is a free-text `status.notice` ("your API Key subscription has
    expired and will be disabled shortly…"). There is no machine-readable plan
    status or plan name, so a health check that reads `key/info` reports the key
    as fine while every data endpoint refuses it.

13. **`community/trending/token` caps `limit` at 5, undocumented.** (live, 2026-11-26)
    `limit=10` returned HTTP 400, "limit must be an integer between 1 and 5". The
    reference gives no range.

## What worked well

- **`fundingSource` on holder rows.** (live) 85 of the top 100 PEPE holders carried one. It makes wallet clustering possible without an indexer.
- **Index constituents with weights**, keyless, from `/v3/index/cmc20-latest`. (live)
- **`credit_count` on every response**, which makes a per-request receipt and a credit budget straightforward. (docs)
- **0-credit Community endpoints.** (docs) Polling them every five minutes costs nothing.
- **Stable `data-test` hooks on the Community page** (`post-item`, `post-handle`, `post-coin`). (live, 2026-11-24) They are what makes a small, robust extension possible.

## Phase 0 probe, 2026-11-26

Run with the team's key. Raw responses: `fixtures/2026-11-26-expired-key/`.

| Probe | Result |
|---|---|
| `/v1/key/info` | HTTP 200; monthly limit 450,000; notice that the subscription has expired |
| `/v1/content/posts/latest`, `/posts/top` | HTTP 402, error 1004 (plan expired) |
| `/v3/cryptocurrency/quotes/latest`, `/quotes/historical` | HTTP 402, error 1004 |
| `POST /v1/dex/holders/list` | HTTP 402, error 1004 |
| `/v1/community/trending/token?limit=10` | HTTP 400, limit must be 1–5 (finding 13) |

No credits were charged. The findings marked **docs** above are still
unconfirmed: they need a working key. To add once the key works: whether posts
carry the Bullish/Bearish tag or a stable author id, how far `last_score` pages
back, and which endpoints the hackathon Startup tier refuses.
