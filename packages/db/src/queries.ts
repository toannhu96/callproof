import { LEADERBOARD, PRIMARY_HORIZON, type HorizonKey } from "@tr/core";
import { and, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { Db } from "./client";
import { apiReceipts, authors, authorStats, calls, coins, meta, outcomes, posts, priceSnapshots, runs, verdicts } from "./schema";

export type DataMode = "demo" | "live" | "empty";

export async function getDataMode(db: Db): Promise<DataMode> {
  const [row] = await db.select().from(meta).where(eq(meta.key, "data_mode"));
  if (row?.value === "demo") return "demo";
  const [any] = await db.select({ id: posts.id }).from(posts).limit(1);
  return any ? "live" : "empty";
}

export async function setMeta(db: Db, key: string, value: string) {
  await db.insert(meta).values({ key, value }).onConflictDoUpdate({ target: meta.key, set: { value } });
}

const count = sql<number>`count(*)::int`;

export async function getOverview(db: Db) {
  const [[p], [c], [a], [g], [pending], lastRun] = await Promise.all([
    db.select({ n: count }).from(posts),
    db.select({ n: count }).from(calls),
    db.select({ n: count }).from(authors),
    db.select({ n: count }).from(outcomes).where(and(eq(outcomes.horizon, PRIMARY_HORIZON), eq(outcomes.status, "graded"))),
    db.select({ n: count }).from(posts).where(eq(posts.classStatus, "pending")),
    db.select().from(runs).where(eq(runs.kind, "record")).orderBy(desc(runs.startedAt)).limit(1),
  ]);
  return {
    posts: p!.n,
    calls: c!.n,
    authors: a!.n,
    graded: g!.n,
    pendingClassification: pending!.n,
    lastRecordRun: lastRun[0] ?? null,
  };
}

/**
 * Headline comparison: do the most-liked authors call the market better than
 * everyone else? Pools decided calls, so a prolific author weighs more.
 */
export async function getPopularityVsAccuracy(db: Db, horizon: HorizonKey = PRIMARY_HORIZON) {
  const rows = await db
    .select({ authorId: authorStats.authorId, hits: authorStats.hits, misses: authorStats.misses, totalLikes: authorStats.totalLikes, influence: authors.influenceScore, followers: authors.followers })
    .from(authorStats)
    .innerJoin(authors, eq(authors.id, authorStats.authorId))
    .where(eq(authorStats.horizon, horizon));
  const measure = reachMeasure(rows);
  const popularity = (r: (typeof rows)[number]) => (measure === "followers" ? (r.followers ?? 0) : measure === "influence" ? (r.influence ?? 0) : r.totalLikes);
  const withCalls = rows.filter((r) => r.hits + r.misses > 0).sort((x, y) => popularity(y) - popularity(x));
  if (withCalls.length < 10) return null;
  const cut = Math.max(1, Math.round(withCalls.length * 0.2));
  const pool = (list: typeof withCalls) => {
    const hits = list.reduce((s, r) => s + r.hits, 0);
    const decided = list.reduce((s, r) => s + r.hits + r.misses, 0);
    return { authors: list.length, hits, decided, hitRate: decided > 0 ? hits / decided : null };
  };
  return { topByLikes: pool(withCalls.slice(0, cut)), everyoneElse: pool(withCalls.slice(cut)), horizon, measure };
}

/**
 * How reach is measured for a set of authors: CoinMarketCap followers when the
 * post pages gave them, the Influence Score for rows from an earlier version,
 * and likes on the author's calls otherwise.
 */
export function reachMeasure(rows: { followers: number | null; influence?: number | null; influenceScore?: number | null }[]): "followers" | "influence" | "likes" {
  if (rows.some((r) => r.followers !== null)) return "followers";
  if (rows.some((r) => (r.influence ?? r.influenceScore ?? null) !== null)) return "influence";
  return "likes";
}

/** How each verdict label has actually performed. */
export async function getVerdictScorecard(db: Db, horizon: HorizonKey = PRIMARY_HORIZON) {
  const rows = await db
    .select({
      label: verdicts.label,
      hits: sql<number>`count(*) filter (where ${outcomes.result} = 'hit')::int`,
      misses: sql<number>`count(*) filter (where ${outcomes.result} = 'miss')::int`,
      flats: sql<number>`count(*) filter (where ${outcomes.result} = 'flat')::int`,
      meanReturnPct: sql<number | null>`avg(${outcomes.directionalReturnPct})`,
    })
    .from(verdicts)
    .innerJoin(outcomes, and(eq(outcomes.callId, verdicts.callId), eq(outcomes.horizon, horizon), eq(outcomes.status, "graded")))
    .groupBy(verdicts.label);
  return rows;
}

const callColumns = {
  callId: calls.id,
  postId: posts.id,
  postTime: calls.postTime,
  text: posts.text,
  source: posts.source,
  timeErrorMs: posts.timeErrorMs,
  likeCount: posts.likeCount,
  commentCount: posts.commentCount,
  direction: calls.direction,
  directionSource: calls.directionSource,
  entryPrice: calls.entryPrice,
  drift24hPct: calls.drift24hPct,
  authorId: authors.id,
  nickname: authors.nickname,
  displayName: authors.displayName,
  avatarUrl: authors.avatarUrl,
  coinId: coins.id,
  symbol: coins.symbol,
  coinName: coins.name,
  coinSlug: coins.slug,
  verdict: verdicts.label,
  reasons: verdicts.reasons,
  outcomeStatus: outcomes.status,
  result: outcomes.result,
  directionalReturnPct: outcomes.directionalReturnPct,
  alphaVsBtcPct: outcomes.alphaVsBtcPct,
  authorHits: authorStats.hits,
  authorMisses: authorStats.misses,
  authorHitRate: authorStats.hitRate,
};

function callQuery(db: Db) {
  return db
    .select(callColumns)
    .from(calls)
    .innerJoin(posts, eq(posts.id, calls.postId))
    .innerJoin(authors, eq(authors.id, calls.authorId))
    .innerJoin(coins, eq(coins.id, calls.coinId))
    .leftJoin(verdicts, eq(verdicts.callId, calls.id))
    .leftJoin(outcomes, and(eq(outcomes.callId, calls.id), eq(outcomes.horizon, PRIMARY_HORIZON)))
    .leftJoin(authorStats, and(eq(authorStats.authorId, calls.authorId), eq(authorStats.horizon, PRIMARY_HORIZON)));
}

export type FeedItem = Awaited<ReturnType<typeof getFeed>>[number];

/** Newest-recorded calls first, ordered by call id so `before` paginates without gaps. */
export async function getFeed(db: Db, opts: { limit?: number; before?: number; verdict?: "FOLLOW" | "SKIP" | "FADE" | "NO_RECORD" } = {}) {
  const filters = [opts.before ? lt(calls.id, opts.before) : undefined, opts.verdict ? eq(verdicts.label, opts.verdict) : undefined].filter((f) => f !== undefined);
  return callQuery(db)
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(desc(calls.id))
    .limit(Math.min(opts.limit ?? 30, 100));
}

export async function getAuthorCalls(db: Db, authorId: number, limit = 100) {
  return callQuery(db).where(eq(calls.authorId, authorId)).orderBy(desc(calls.postTime)).limit(limit);
}

export type LeaderboardRow = Awaited<ReturnType<typeof getLeaderboard>>[number];

export async function getLeaderboard(db: Db, horizon: HorizonKey = PRIMARY_HORIZON) {
  const rows = await db
    .select({
      authorId: authors.id,
      nickname: authors.nickname,
      displayName: authors.displayName,
      avatarUrl: authors.avatarUrl,
      followers: authors.followers,
      graded: authorStats.graded,
      hits: authorStats.hits,
      misses: authorStats.misses,
      flats: authorStats.flats,
      hitRate: authorStats.hitRate,
      wilsonLower: authorStats.wilsonLower,
      wilsonUpper: authorStats.wilsonUpper,
      meanReturnPct: authorStats.meanReturnPct,
      meanAlphaPct: authorStats.meanAlphaPct,
      totalCalls: authorStats.totalCalls,
      totalLikes: authorStats.totalLikes,
      influenceScore: authors.influenceScore,
    })
    .from(authorStats)
    .innerJoin(authors, eq(authors.id, authorStats.authorId))
    .where(eq(authorStats.horizon, horizon));
  return rows
    .map((r) => ({ ...r, ranked: r.hits + r.misses >= LEADERBOARD.minGradedCalls }))
    .sort((x, y) => Number(y.ranked) - Number(x.ranked) || (y.wilsonLower ?? -1) - (x.wilsonLower ?? -1) || y.graded - x.graded);
}

export async function getAuthor(db: Db, idOrNickname: number | string) {
  const where = typeof idOrNickname === "number" ? eq(authors.id, idOrNickname) : eq(authors.nickname, idOrNickname);
  const [author] = await db.select().from(authors).where(where);
  if (!author) return null;
  const stats = await db.select().from(authorStats).where(eq(authorStats.authorId, author.id));
  const byCoin = await db
    .select({
      symbol: coins.symbol,
      hits: sql<number>`count(*) filter (where ${outcomes.result} = 'hit')::int`,
      misses: sql<number>`count(*) filter (where ${outcomes.result} = 'miss')::int`,
    })
    .from(calls)
    .innerJoin(coins, eq(coins.id, calls.coinId))
    .innerJoin(outcomes, and(eq(outcomes.callId, calls.id), eq(outcomes.horizon, PRIMARY_HORIZON), eq(outcomes.status, "graded")))
    .where(eq(calls.authorId, author.id))
    .groupBy(coins.symbol);
  return { author, stats, byCoin };
}

/** Everything behind one call, including the API receipts that produced its numbers. */
export async function getCall(db: Db, callId: number) {
  const [row] = await callQuery(db).where(eq(calls.id, callId));
  if (!row) return null;
  const [call] = await db.select().from(calls).where(eq(calls.id, callId));
  const [post] = await db.select().from(posts).where(eq(posts.id, row.postId));
  const allOutcomes = await db.select().from(outcomes).where(eq(outcomes.callId, callId));
  const [verdict] = await db.select().from(verdicts).where(eq(verdicts.callId, callId));

  // Receipts: the posts call that first surfaced the post, and the quote calls behind each price.
  const priceTimes = [call!.entryPriceAt, ...allOutcomes.map((o) => o.exitPriceAt)].filter((d): d is Date => d instanceof Date);
  const snapshotRuns = priceTimes.length
    ? await db.select({ runId: priceSnapshots.runId, at: priceSnapshots.at }).from(priceSnapshots).where(and(eq(priceSnapshots.coinId, call!.coinId), inArray(priceSnapshots.at, priceTimes)))
    : [];
  const runIds = [...new Set(snapshotRuns.map((s) => s.runId).filter((id): id is number => id !== null))];
  // Snapshots saved by "price now" before it recorded a run have no run id. Their receipt is
  // the latest-quote call for this coin made just before the snapshot time.
  const orphanTimes = snapshotRuns.filter((s) => s.runId === null).map((s) => s.at);
  const orphanFilters = orphanTimes.map((at) =>
    and(
      isNull(apiReceipts.runId),
      eq(apiReceipts.endpoint, "/v3/cryptocurrency/quotes/latest"),
      gte(apiReceipts.fetchedAt, new Date(at.getTime() - 30_000)),
      lte(apiReceipts.fetchedAt, new Date(at.getTime() + 5_000)),
      sql`(',' || (${apiReceipts.params}->>'id') || ',') like ${"%," + call!.coinId + ",%"}`,
    ),
  );
  const receiptFilters = [
    post?.firstSeenRunId ? and(eq(apiReceipts.runId, post.firstSeenRunId), eq(apiReceipts.endpoint, "/v1/content/posts/latest"), sql`${apiReceipts.params}->>'id' = ${String(call!.coinId)}`) : undefined,
    runIds.length ? and(inArray(apiReceipts.runId, runIds), inArray(apiReceipts.endpoint, ["/v3/cryptocurrency/quotes/latest", "/v3/cryptocurrency/quotes/historical"])) : undefined,
    ...orphanFilters,
  ].filter((f) => f !== undefined);
  const receipts = receiptFilters.length ? await db.select().from(apiReceipts).where(or(...receiptFilters)).orderBy(apiReceipts.fetchedAt) : [];

  return { ...row, call: call!, post: post!, outcomes: allOutcomes, verdictRow: verdict ?? null, receipts };
}

export async function getRecentReceipts(db: Db, limit = 20) {
  return db.select().from(apiReceipts).orderBy(desc(apiReceipts.fetchedAt)).limit(limit);
}

export async function getCreditsUsedSince(db: Db, since: Date) {
  const [row] = await db.select({ n: sql<number>`coalesce(sum(${apiReceipts.creditCount}), 0)::int` }).from(apiReceipts).where(gte(apiReceipts.fetchedAt, since));
  return row?.n ?? 0;
}

/** Id of the most recent call that has a graded outcome at the primary horizon, if any. */
export async function getLatestGradedCallId(db: Db): Promise<number | null> {
  const [row] = await db
    .select({ callId: outcomes.callId })
    .from(outcomes)
    .where(and(eq(outcomes.horizon, PRIMARY_HORIZON), eq(outcomes.status, "graded")))
    .orderBy(desc(outcomes.callId))
    .limit(1);
  return row?.callId ?? null;
}
