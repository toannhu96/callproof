<p><img src="docs/logo.svg" alt="CallProof: proof for every crypto call" width="300"></p>

# CallProof

**Proof for every crypto call.**

**Who on CoinMarketCap Community is actually right?**

CMC Community shows every post with a Bullish/Bearish tag, a tagged coin and the
author's Influence Score. It never shows whether the author's earlier calls were
right. CallProof records each call, grades it against CoinMarketCap prices,
and keeps a public record per author.

Entry for *Build with CMC: API Hackathon, Round 2*.

> **Status: live at https://track-record-lyart.vercel.app** (Vercel + TiDB Cloud
> Postgres, CoinMarketCap Startup key). CoinMarketCap's Startup plan refuses every
> Community endpoint (HTTP 403, error 1006), so posts come from links people paste:
> the server reads that one public post page and prices it from the API.
> See [What is not done yet](#what-is-not-done-yet).

## What it does

1. **Checks a post from its link.** Paste `https://coinmarketcap.com/community/post/<id>` on the home page. The server reads that public post page once and takes the author, tagged coins, Bullish/Bearish tag, exact time and text from CoinMarketCap's own page data. Only the id is taken from the paste; the page fetched is always the canonical CMC URL.
2. **Prices** the post from CoinMarketCap: the entry price, the prices an hour and a day before, and the price at every horizon already passed, from 5-minute price history. A post from last week is graded at 1h, 24h and 7d the moment it is checked. A daily recorder also stores prices for the top and trending coins.
3. **Reads** untagged posts with OpenAI's Decisions API to decide whether they are price calls, and in which direction. Posts the author tagged Bullish or Bearish skip the model.
4. **Grades** each call 1 hour, 24 hours and 7 days later: the coin's move in the call's direction, and that move minus Bitcoin's. A horizon is graded only if the post time is known well enough for it (see below).
5. **Ranks** authors by the lower bound of their hit rate, so a long record beats a lucky short one.
6. **Issues a verdict** on each new call (Follow, Skip, Fade) from fixed rules over the author's record, and publishes how those verdicts turned out.
7. **Shows its work**: every number links to the CoinMarketCap request behind it, with a `curl` line and a response hash.

Call pages and feed cards also show the coin's **price now** (CoinMarketCap latest
quote, cached five minutes per coin) with the move since the post. It is context,
never a grade. Re-checking a link grades any horizon that has come due since.

The look follows CoinMarketCap's design system (Inter, its blue, green and red, its
table and card styles, light and night themes), with values read from its live
stylesheet. CallProof keeps its own name and mark, and is not affiliated with
CoinMarketCap.

The web app has the paste-a-link box, a live feed, a leaderboard, author pages, a
receipt page per call, and `/judge`, a no-login walkthrough.

Design rule: **code computes every number; the model only reads text.** The
verdict is never chosen by a model.

## CoinMarketCap endpoints used

| Endpoint | Used for |
|---|---|
| `GET /v3/cryptocurrency/quotes/historical` | Entry, exit and "before the post" prices at 5-minute resolution, several coins per call (1 credit) |
| `GET /v3/cryptocurrency/quotes/latest` | "Price now" on call pages (cached 5 minutes per coin) and one snapshot per recorder pass |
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

### How a post is read

The post page embeds the post as JSON (`<script id="__NEXT_DATA__">`, under
`props.pageProps.dehydratedState`). From it: `postTime` (exact, epoch ms),
`owner.handle`, `currencies` (CMC coin ids; the main coin is the first one tagged in
the text), `textContent` and `sentiment`. The Bullish/Bearish tag on feed cards
matched the sign of `sentiment` in every post checked (6 of 6, saved in
`fixtures/2026-12-02-post-pages/`); the `bullish` field did not, and is ignored.
Whether the author picks that tag or CMC assigns it is undocumented, so the site
calls it "the tag CoinMarketCap shows". Untagged posts go to the classifier.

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

End-to-end: builds the app, starts it against stand-in CoinMarketCap (API and post
pages) and OpenAI servers on a throwaway database, and drives the whole flow in a
browser (paste links, prices from history, classify, grade at 1h and 24h, bad links,
every page, the public API and a refused key):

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
   Leave `POSTS_SOURCE` empty: posts come from checked links.
5. `apps/web/vercel.json` runs the recorder and the grader once a day, the most a
   Vercel Hobby plan allows. Grading does not depend on the schedule: exit prices
   come from CoinMarketCap's price history, so a late run grades correctly. To grade
   sooner, call the same routes from any scheduler (or a Pro plan cron) with
   `Authorization: Bearer $CRON_SECRET`, e.g. `/api/cron/grade` every 15 minutes.
## Layout

```
apps/web         Next.js app: pages, public read API, cron routes
packages/core    Pure logic: CMC client, grading, statistics, verdict rules, classifier
packages/db      Drizzle schema, migrations, recorder/grader pipeline, queries
eval/            Hand-labelled posts for fitting classifier thresholds (empty until labelled)
fixtures/        Raw CoinMarketCap responses and post pages saved live
```

## What is not done yet

- **Hit rates need checked posts.** Records grow only as people paste links. A record is the sample of an author's calls that people chose to check, not all of them.
- **The tag is CoinMarketCap's displayed tag**, read from the sign of `sentiment` (6 of 6 cards matched). Whether the author chose it is undocumented.
- **The server reads CMC post pages.** One page per checked link, like a link preview, and no crawling. CMC could block or change these pages; checking then fails with a clear message and existing calls are unaffected. Ask CoinMarketCap whether this is acceptable for the hackathon.
- **Decisions API never called for real.** Tagged posts skip it; untagged posts wait as "pending" until `OPENAI_API_KEY` is set. Request and response handling are unit-tested against OpenAI's reference shape only.
- **Classifier thresholds are provisional** until `eval/labels.jsonl` is filled and `pnpm eval` is run.
- **Rate limiting** is per server instance: 10 link checks a minute per IP, and the CDN cache protects reads. A post already stored costs nothing to check again.
- Not done from the plan: per-author share images, the KOL-wallet signal.

## Notes

Data provided by CoinMarketCap.com. Results are before fees and slippage. A past
hit rate does not predict future calls. Nothing here is financial advice.

API findings for the CoinMarketCap team are in [FEEDBACK.md](./FEEDBACK.md).
