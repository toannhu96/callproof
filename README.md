# Track Record

**Who on CoinMarketCap Community is actually right?**

CMC Community shows every post with a Bullish/Bearish tag, a tagged coin and the
author's Influence Score. It never shows whether the author's earlier calls were
right. Track Record records each call, grades it against CoinMarketCap prices,
and keeps a public record per author.

Entry for *Build with CMC: API Hackathon, Round 2*.

> **Status: running live on a Startup key since 2026-12-01.** CoinMarketCap's
> Startup plan refuses every Community endpoint (HTTP 403, error 1006), so posts
> come from the browser extension and prices come from the API. A live pass
> recorded 34 coins, took 6 real posts from the Community page, created 3 calls
> from authors' own tags with entry prices from CoinMarketCap price history, and
> spent 10 credits. No call has reached a horizon yet, so no live hit rate exists.
> See [What is not done yet](#what-is-not-done-yet).

## What it does

1. **Collects posts** through the extension: when someone views `coinmarketcap.com/community`, it reports what the page already shows (post id, handle, tagged coins, Bullish/Bearish tag, age, text). Sharing can be turned off in the extension popup.
2. **Prices** every post from CoinMarketCap: the entry price, and the prices an hour and a day before, from 5-minute price history. A recorder also stores a price for the top and trending coins every five minutes.
3. **Reads** untagged posts with OpenAI's Decisions API to decide whether they are price calls, and in which direction. Posts the author tagged Bullish or Bearish skip the model.
4. **Grades** each call 1 hour, 24 hours and 7 days later: the coin's move in the call's direction, and that move minus Bitcoin's. A horizon is graded only if the post time is known well enough for it (see below).
5. **Ranks** authors by the lower bound of their hit rate, so a long record beats a lucky short one.
6. **Issues a verdict** on each new call (Follow, Skip, Fade) from fixed rules over the author's record, and publishes how those verdicts turned out.
7. **Shows its work**: every number links to the CoinMarketCap request behind it, with a `curl` line and a response hash.

Two surfaces share one backend:

- **Web app**: live feed, leaderboard, author pages, a receipt page per call, and `/judge`, a no-login walkthrough.
- **Browser extension**: adds each author's hit rate beside their posts on `coinmarketcap.com/community`.

Design rule: **code computes every number; the model only reads text.** The
verdict is never chosen by a model.

## CoinMarketCap endpoints used

| Endpoint | Used for |
|---|---|
| `GET /v3/cryptocurrency/quotes/historical` | Entry, exit and "before the post" prices at 5-minute resolution, several coins per call (1 credit) |
| `GET /v3/cryptocurrency/quotes/latest` | One batched price snapshot per recorder pass |
| `GET /v3/cryptocurrency/listings/latest` | Top coins by market cap to track |
| `GET /v1/cryptocurrency/trending/latest` | Trending coins to track |
| `GET /v1/key/info` | Plan and credit limits (probe and health) |

Refused on Startup (probed live 2026-12-01, raw responses in `fixtures/2026-12-01-startup/`):
`/v1/content/posts/latest`, `/v1/content/posts/top`, `/v1/content/latest`,
`/v1/community/trending/token`, `/v1/community/trending/topic`, `/v5/cryptocurrency/ohlcv/historical`.
The code to read posts from the API is kept: set `POSTS_SOURCE=api` on a plan that allows it.

Real response, `quotes/historical` for BTC and ETH at 5 minutes, 2026-12-01 (trimmed):

```json
{"data": {"1": {"id": 1, "symbol": "BTC", "quotes": [
  {"timestamp": "2026-12-01T11:20:00.000Z", "quote": {"USD": {"price": 61265.09448276962, ...}}}, ...]},
  "1027": {...}},
 "status": {"error_code": 0, "credit_count": 1, "elapsed": 10}}
```

### How a post gets its time

The Community page shows an age ("15 minutes", "2h", "Nov 30"), not a time. The
server takes its own clock when the report arrives, subtracts the age, and keeps
the error: ±30 s for minutes, ±30 min for hours, ±12 h for days, ±14 h for a
date. A horizon is graded only when the error is at most a quarter of it, so an
hour-old post is graded at 24h and 7d, and a date-only post at 7d. The rest are
shown as "Not graded". The client's clock is never used.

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

To run the database tests through the production driver on a real Postgres
server (each suite creates and drops its own database):

```bash
TEST_DATABASE_URL=postgresql://user@localhost:5432/postgres pnpm --filter @tr/db test
```

End-to-end: builds the app and the extension, starts them against stand-in
CoinMarketCap and OpenAI servers on a throwaway database, and drives the whole
flow in a browser (extension reports posts, prices from history, classify, grade
at 1h and 24h, every page, the public API, a refused key, and the extension's
badges and reports on a copy of the Community page):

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
3. Point `DATABASE_URL` at a Postgres database (Postgres 14+ or compatible; tested on
   Postgres 16, target TiDB Cloud's Postgres endpoint). TLS is required and verified for
   any host other than localhost. Apply the schema, then check that the server supports
   every SQL feature the app uses:
   ```bash
   DATABASE_URL='postgresql://…' pnpm --filter @tr/db migrate
   ```
   ```bash
   DATABASE_URL='postgresql://…' pnpm --filter @tr/db smoke
   ```
   The smoke check prints PASS or FAIL per feature (`ON CONFLICT`, `RETURNING`,
   `FILTER`, `jsonb`, `timestamptz`) and per app query, and leaves nothing behind.
   On Vercel the build also runs the migrations when `DATABASE_URL` is set.
4. Deploy `apps/web` to Vercel with `CMC_PRO_API_KEY`, `OPENAI_API_KEY`, `DATABASE_URL`, `CRON_SECRET` and `NEXT_PUBLIC_SITE_URL`.
   Leave `POSTS_SOURCE` empty: posts come from the extension.
5. `apps/web/vercel.json` runs the recorder and the grader once a day, the most a
   Vercel Hobby plan allows. Grading does not depend on the schedule: exit prices
   come from CoinMarketCap's price history, so a late run grades correctly. To grade
   sooner, call the same routes from any scheduler (or a Pro plan cron) with
   `Authorization: Bearer $CRON_SECRET`, e.g. `/api/cron/grade` every 15 minutes.
6. Build the extension against the deployed site:
   ```bash
   WXT_API_BASE=https://your-site.example pnpm --filter @tr/extension build
   ```
   Load `apps/extension/.output/chrome-mv3` via `chrome://extensions` → Developer mode → Load unpacked.
   Against a local server (`http://localhost:3000`), Chrome blocks a public page
   from calling `localhost` unless the extension is allowed local network access;
   a deployed HTTPS site has no such problem.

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

- **No graded live calls yet.** The first live posts were taken on 2026-12-01; their 24h and 7d horizons fall due after that. Hit rates need days of extension use before 9 Dec.
- **Coverage depends on extension users.** Only posts someone viewed with the extension are recorded, so a record is a sample of an author's calls.
- **Reports are not verified.** Anyone can post an observation to the API. Mitigations: per-IP rate limit (20 requests a minute, 50 posts each), first report wins, only coins CoinMarketCap knows, and every call links to the original post. This is not a proof.
- **Post times are approximate** (see above). The 1h horizon is graded only for posts reported within minutes of being made.
- **Ask CoinMarketCap** whether reading the public Community page this way is acceptable for the hackathon. No server-side scraping is done.
- **Decisions API never called for real.** Tagged posts skip it; untagged posts wait as "pending" until `OPENAI_API_KEY` is set. Request and response handling are unit-tested against OpenAI's reference shape only.
- **Classifier thresholds are provisional** until `eval/labels.jsonl` is filled and `pnpm eval` is run.
- **Extension:** selectors were verified against the live page on 2026-11-24 and 2026-12-01. It has no icons yet, which the Chrome Web Store requires.
- **Rate limiting** on the public API is per server instance; the CDN cache is the main protection for reads.
- Not done from the plan: per-author share images, the KOL-wallet signal.

## Notes

Data provided by CoinMarketCap.com. Results are before fees and slippage. A past
hit rate does not predict future calls. Nothing here is financial advice.

API findings for the CoinMarketCap team are in [FEEDBACK.md](./FEEDBACK.md).
