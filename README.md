# Track Record

**Who on CoinMarketCap Community is actually right?**

CMC Community shows every post with a Bullish/Bearish tag, a tagged coin and the
author's Influence Score. It never shows whether the author's earlier calls were
right. Track Record records each call, grades it against CoinMarketCap prices,
and keeps a public record per author.

Entry for *Build with CMC: API Hackathon, Round 2*.

> **Status: built and tested locally on synthetic demo data.** A first live run
> on 2026-11-26 found the team's CoinMarketCap key expired (HTTP 402, error 1004),
> so no live data has been recorded yet and this README makes no claim about real
> authors. See [What is not done yet](#what-is-not-done-yet).

## What it does

1. **Records** the latest Community posts for the top coins and trending tokens, and a price for each coin, every five minutes.
2. **Reads** each post with OpenAI's Decisions API to decide whether it is a price call, and in which direction.
3. **Grades** each call 1 hour, 24 hours and 7 days later: the coin's move in the call's direction, and that move minus Bitcoin's.
4. **Ranks** authors by the lower bound of their hit rate, so a long record beats a lucky short one.
5. **Issues a verdict** on each new call (Follow, Skip, Fade) from fixed rules over the author's record, and publishes how those verdicts turned out.
6. **Shows its work**: every number links to the CoinMarketCap request behind it, with a `curl` line and a response hash.

Two surfaces share one backend:

- **Web app**: live feed, leaderboard, author pages, a receipt page per call, and `/judge`, a no-login walkthrough.
- **Browser extension**: adds each author's hit rate beside their posts on `coinmarketcap.com/community`.

Design rule: **code computes every number; the model only reads text.** The
verdict is never chosen by a model.

## CoinMarketCap endpoints used

| Endpoint | Used for |
|---|---|
| `GET /v1/content/posts/latest` | New Community posts per coin (0 credits) |
| `GET /v1/community/trending/token` | Which extra coins the Community is discussing (0 credits) |
| `GET /v3/cryptocurrency/listings/latest` | Top coins by market cap to track |
| `GET /v3/cryptocurrency/quotes/latest` | One batched price snapshot per pass; the source of every grade |
| `GET /v1/key/info` | Plan and credit limits (probe and CI) |

The Phase 0 probe also calls `posts/top`, `quotes/historical` and
`POST /v1/dex/holders/list` to learn what the current plan allows.

Real calls so far (2026-11-26, key expired), from `fixtures/2026-11-26-expired-key/`:

```json
GET /v1/content/posts/latest?id=1  ->  HTTP 402
{"status": {"error_code": 1004, "error_message": "Your API Key's subscription plan has expired.", "credit_count": 0}}
```

The recorder's live behaviour on that key: it stopped at the first refusal,
logged the receipt, returned HTTP 503 "CoinMarketCap refused the API key", and
`/judge` and `/api/v1/health` showed the cause. A successful request and response
will replace this once the key works.

## Run it locally

Requires Node 22 and pnpm 10.

```bash
pnpm install
```

```bash
pnpm db:seed
```

```bash
pnpm dev
```

With no `DATABASE_URL`, the app uses a local in-process Postgres (PGlite) under
`.pglite/`. `pnpm db:seed` fills it with **synthetic** demo data; every page then
shows a "Demo data" banner. Delete `.pglite/` to start empty.

Checks:

```bash
pnpm test
```

End-to-end: builds the app and the extension, starts them against stand-in
CoinMarketCap and OpenAI servers on a throwaway database, and drives the whole
flow in a browser (record, classify, grade at 1h and 24h, every page, the public
API, an expired key, and the extension's badges on a copy of the Community page):

```bash
pnpm e2e
```

```bash
pnpm typecheck
```

## Go live

1. Copy `.env.example` to `.env` and fill in the keys. Never commit `.env`.
2. Run the probes and read the answers; they decide a few design branches:
   ```bash
   CMC_PRO_API_KEY=... pnpm probe
   ```
3. Create a Neon Postgres database, set `DATABASE_URL`, and run `pnpm --filter @tr/db migrate`.
4. Deploy `apps/web` to Vercel with `CMC_PRO_API_KEY`, `OPENAI_API_KEY`, `DATABASE_URL`, `CRON_SECRET` and `NEXT_PUBLIC_SITE_URL`.
5. `apps/web/vercel.json` schedules the recorder every 5 minutes and the grader hourly. If the Vercel plan does not allow 5-minute crons, call the same routes from any scheduler with `Authorization: Bearer $CRON_SECRET`.
6. Build the extension against the deployed site:
   ```bash
   WXT_API_BASE=https://your-site.example pnpm --filter @tr/extension build
   ```
   Load `apps/extension/.output/chrome-mv3` via `chrome://extensions` → Developer mode → Load unpacked.

## Layout

```
apps/web         Next.js app: pages, public read API, cron routes
apps/extension   Manifest V3 extension (WXT): content script and popup
packages/core    Pure logic: CMC client, grading, statistics, verdict rules, classifier
packages/db      Drizzle schema, migrations, recorder/grader pipeline, queries
eval/            Hand-labelled posts for fitting classifier thresholds (empty until labelled)
fixtures/        Raw CoinMarketCap responses saved by the probe
```

## What is not done yet

- **No live data.** The CoinMarketCap key's plan has expired (HTTP 402, error 1004 on every data endpoint). The recorder ran live once and failed cleanly; it needs a working key and a deployment.
- **Phase 0 probes ran, but only the key endpoint answered.** Whether the posts API returns the Bullish/Bearish tag, a stable author id, or history beyond the latest page is still unknown. The code handles either answer.
- **Decisions API never called for real.** Request and response handling follow OpenAI's reference and are unit-tested against that shape only.
- **Classifier thresholds are provisional** until `eval/labels.jsonl` is filled and `pnpm eval` is run.
- **Extension:** selectors were verified against the live page on 2026-11-24 and the badge beside the Bullish/Bearish tag was checked visually there. The fallback position for posts without a tag is covered by tests on a copied fixture but was not seen on the live page. It has no icons yet, which the Chrome Web Store requires.
- **Post links** to `coinmarketcap.com/community/post/<id>/` are an assumed URL format, not yet confirmed.
- **Rate limiting** on the public API is per server instance; the CDN cache is the main protection.
- **The end-to-end suite uses stand-in APIs.** It follows the documented and saved live response shapes, but the Community post shape is still unconfirmed live. Rerun it against the real API once the key works.
- Not done from the plan: per-author share images, the KOL-wallet signal.

## Notes

Data provided by CoinMarketCap.com. Results are before fees and slippage. A past
hit rate does not predict future calls. Nothing here is financial advice.

API findings for the CoinMarketCap team are in [FEEDBACK.md](./FEEDBACK.md).
