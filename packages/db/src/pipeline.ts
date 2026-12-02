import {
  buildAuthorRecord,
  CmcError,
  decideVerdict,
  extractCoinIds,
  GRADING,
  gradeCall,
  HORIZONS,
  horizonAllowed,
  parsePostTime,
  pctChange,
  PRIMARY_HORIZON,
  readDeclaredTag,
  RECORDER,
  type ApiReceipt,
  type AuthorRecord,
  type Classification,
  type CmcClient,
  type CmcPost,
  type Direction,
  type PagePost,
  type PostForClassification,
} from "@tr/core";
import { and, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import type { Db } from "./client";
import { apiReceipts, authors, authorStats, calls, coins, outcomes, postCoins, posts, priceSnapshots, runs, verdicts } from "./schema";

const BTC_ID = 1;
const HOUR = 3_600_000;

export type ClassifyFn = (post: PostForClassification) => Promise<Classification>;

/* ------------------------------------------------------------------ helpers */

export async function startRun(db: Db, kind: "record" | "grade" | "seed" | "ingest", at: Date = new Date()): Promise<number> {
  const [row] = await db.insert(runs).values({ kind, startedAt: at }).returning({ id: runs.id });
  return row!.id;
}

export async function finishRun(db: Db, runId: number, stats: Record<string, unknown>, error?: string, at: Date = new Date()) {
  await db.update(runs).set({ finishedAt: at, stats, error: error ?? null }).where(eq(runs.id, runId));
}

export function receiptWriter(db: Db, runId: number) {
  return async (r: ApiReceipt) => {
    await db.insert(apiReceipts).values({ ...r, runId });
  };
}

/** Nearest stored price to `at`, or null when none is within tolerance. */
export async function nearestPrice(db: Db, coinId: number, at: Date, toleranceMs: number = GRADING.snapshotToleranceMs) {
  const rows = await db
    .select({ at: priceSnapshots.at, priceUsd: priceSnapshots.priceUsd })
    .from(priceSnapshots)
    .where(
      and(
        eq(priceSnapshots.coinId, coinId),
        gte(priceSnapshots.at, new Date(at.getTime() - toleranceMs)),
        lte(priceSnapshots.at, new Date(at.getTime() + toleranceMs)),
      ),
    );
  let best: { at: Date; priceUsd: number } | null = null;
  for (const row of rows) {
    if (!best || Math.abs(row.at.getTime() - at.getTime()) < Math.abs(best.at.getTime() - at.getTime())) best = row;
  }
  return best;
}

async function driftPct(db: Db, coinId: number, at: Date, lookbackMs: number, priceNow: number): Promise<number | null> {
  const before = await nearestPrice(db, coinId, new Date(at.getTime() - lookbackMs));
  return before ? pctChange(before.priceUsd, priceNow) : null;
}

export async function loadAuthorRecord(db: Db, authorId: number): Promise<AuthorRecord> {
  const rows = await db
    .select({ result: outcomes.result, directionalReturnPct: outcomes.directionalReturnPct, alphaVsBtcPct: outcomes.alphaVsBtcPct })
    .from(outcomes)
    .innerJoin(calls, eq(calls.id, outcomes.callId))
    .where(and(eq(calls.authorId, authorId), eq(outcomes.horizon, PRIMARY_HORIZON), eq(outcomes.status, "graded")));
  return buildAuthorRecord(rows.map((r) => ({ result: r.result!, directionalReturnPct: r.directionalReturnPct!, alphaVsBtcPct: r.alphaVsBtcPct })));
}

/* ------------------------------------------------------------- call creation */

/**
 * Turn a classified post into a call on its main tagged coin, capture the
 * entry price from our own snapshots, and issue a verdict from the author's
 * record *as it stands now* (no look-ahead).
 */
export async function createCallForPost(
  db: Db,
  args: { postId: string; authorId: number; postTime: Date; direction: Direction; directionSource: "declared_tag" | "classifier"; specificity: number | null },
): Promise<number | null> {
  const tagged = await db
    .select({ coinId: postCoins.coinId })
    .from(postCoins)
    .innerJoin(coins, eq(coins.id, postCoins.coinId))
    .where(eq(postCoins.postId, args.postId))
    .orderBy(postCoins.position);
  const coinId = tagged[0]?.coinId;
  if (coinId === undefined) return null;

  const entry = await nearestPrice(db, coinId, args.postTime);
  const btcEntry = coinId === BTC_ID ? null : await nearestPrice(db, BTC_ID, args.postTime);
  const drift1h = entry ? await driftPct(db, coinId, args.postTime, HOUR, entry.priceUsd) : null;
  const drift24h = entry ? await driftPct(db, coinId, args.postTime, 24 * HOUR, entry.priceUsd) : null;

  const [row] = await db
    .insert(calls)
    .values({
      postId: args.postId,
      coinId,
      authorId: args.authorId,
      direction: args.direction,
      directionSource: args.directionSource,
      postTime: args.postTime,
      entryPrice: entry?.priceUsd ?? null,
      entryPriceAt: entry?.at ?? null,
      btcEntryPrice: btcEntry?.priceUsd ?? null,
      drift1hPct: drift1h,
      drift24hPct: drift24h,
    })
    .onConflictDoNothing()
    .returning({ id: calls.id });
  if (!row) return null;

  const record = await loadAuthorRecord(db, args.authorId);
  const verdict = decideVerdict({ record, direction: args.direction, drift1hPct: drift1h, drift24hPct: drift24h, specificity: args.specificity });
  await db
    .insert(verdicts)
    .values({ callId: row.id, label: verdict.label, reasons: verdict.reasons, inputs: verdict.inputs as unknown as Record<string, unknown> })
    .onConflictDoNothing();
  return row.id;
}

/* ------------------------------------------------------------------ recorder */

export interface RecordStats {
  trackedCoins: number;
  snapshots: number;
  postsSeen: number;
  postsNew: number;
  classified: number;
  callsCreated: number;
  postsEndpointBlocked: boolean;
  coinErrors: number;
  creditsUsed: number;
}

async function upsertPost(db: Db, post: CmcPost, runId: number, knownCoins: Set<number>): Promise<boolean> {
  const postTimeMs = parsePostTime(post.post_time);
  if (postTimeMs === null) return false;

  const [author] = await db
    .insert(authors)
    .values({ nickname: post.owner.nickname, avatarUrl: post.owner.avatar_url ?? null })
    .onConflictDoUpdate({ target: authors.nickname, set: { avatarUrl: post.owner.avatar_url ?? null } })
    .returning({ id: authors.id });

  const likeCount = Number.isFinite(post.like_count) ? Math.trunc(post.like_count as number) : 0;
  const commentCount = Number.isFinite(post.comment_count) ? Math.trunc(post.comment_count as number) : 0;
  const inserted = await db
    .insert(posts)
    .values({
      id: post.post_id,
      authorId: author!.id,
      text: post.text_content,
      postTime: new Date(postTimeMs),
      likeCount,
      commentCount,
      language: post.language_code ?? null,
      declaredTag: readDeclaredTag(post as Record<string, unknown>),
      firstSeenRunId: runId,
    })
    .onConflictDoNothing()
    .returning({ id: posts.id });

  if (inserted.length === 0) {
    // Seen before: only the engagement counters can have changed.
    await db.update(posts).set({ likeCount, commentCount }).where(eq(posts.id, post.post_id));
    return false;
  }
  const tagged = post.currencies.filter((c) => knownCoins.has(c.id));
  if (tagged.length > 0) {
    await db
      .insert(postCoins)
      .values(tagged.map((c, position) => ({ postId: post.post_id, coinId: c.id, position })))
      .onConflictDoNothing();
  }
  return true;
}

/**
 * One recorder pass: refresh the tracked coin list, snapshot prices, pull new
 * Community posts, classify them and open calls.
 */
export async function recordOnce(
  db: Db,
  deps: {
    cmc: (onReceipt: (r: ApiReceipt) => Promise<void>) => CmcClient;
    classify?: ClassifyFn;
    now?: Date;
    maxClassify?: number;
    /** Poll the Community API for posts. Off for plans without it (Startup); posts then come from checked links. */
    fetchPosts?: boolean;
  },
): Promise<RecordStats> {
  const now = deps.now ?? new Date();
  const runId = await startRun(db, "record", now);
  const stats: RecordStats = { trackedCoins: 0, snapshots: 0, postsSeen: 0, postsNew: 0, classified: 0, callsCreated: 0, postsEndpointBlocked: false, coinErrors: 0, creditsUsed: 0 };
  const writeReceipt = receiptWriter(db, runId);
  const cmc = deps.cmc(async (r) => {
    stats.creditsUsed += r.creditCount ?? 0;
    await writeReceipt(r);
  });

  try {
    // 1. Tracked coins: top N by market cap, plus what is trending on CMC.
    const listings = await cmc.listingsLatest(RECORDER.topCoins);
    const ids = new Set<number>([BTC_ID, ...listings.data.data.map((c) => c.id)]);
    try {
      const trending = await cmc.trendingLatest(RECORDER.trendingTokens);
      extractCoinIds(trending.data.data).slice(0, RECORDER.trendingTokens).forEach((id) => ids.add(id));
    } catch (e) {
      if (!(e instanceof CmcError)) throw e; // trending is optional; the receipt already records the refusal
    }

    // 2. One batched quote call: coin metadata and a price snapshot for every tracked coin.
    const quotes = await cmc.quotesLatest([...ids]);
    const snapshotAt = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
    const quoteRows = quotes.data.prices;
    if (quoteRows.length > 0) {
      await db
        .insert(coins)
        .values(quoteRows.map((q) => ({ id: q.id, symbol: q.symbol, name: q.name, slug: q.slug })))
        .onConflictDoUpdate({ target: coins.id, set: { symbol: sql`excluded.symbol`, name: sql`excluded.name`, tracked: true } });
      const priced = quoteRows.flatMap((q) => (typeof q.priceUsd === "number" && q.priceUsd > 0 ? [{ coinId: q.id, at: snapshotAt, priceUsd: q.priceUsd, runId }] : []));
      if (priced.length > 0) {
        await db.insert(priceSnapshots).values(priced).onConflictDoNothing();
        stats.snapshots = priced.length;
      }
    }
    const knownCoins = new Set(quoteRows.map((q) => q.id));
    stats.trackedCoins = knownCoins.size;

    // 3. Latest posts per coin, a few coins at a time.
    const coinIds = [...knownCoins];
    for (let i = 0; deps.fetchPosts !== false && i < coinIds.length && !stats.postsEndpointBlocked; i += 5) {
      await Promise.all(
        coinIds.slice(i, i + 5).map(async (coinId) => {
          try {
            const res = await cmc.postsLatest(coinId);
            for (const post of res.data.data.list) {
              stats.postsSeen++;
              if (await upsertPost(db, post, runId, knownCoins)) stats.postsNew++;
            }
          } catch (e) {
            if (e instanceof CmcError && e.kind === "plan") stats.postsEndpointBlocked = true;
            else if (e instanceof CmcError) stats.coinErrors++;
            else throw e;
          }
        }),
      );
    }

    // 4. Classify what is pending and open calls.
    const result = await classifyPending(db, { classify: deps.classify, limit: deps.maxClassify ?? 40 });
    stats.classified = result.classified;
    stats.callsCreated = result.callsCreated;

    await finishRun(db, runId, stats as unknown as Record<string, unknown>);
    return stats;
  } catch (e) {
    await finishRun(db, runId, stats as unknown as Record<string, unknown>, e instanceof Error ? e.message : String(e));
    throw e;
  }
}

/**
 * Turn pending posts into calls, oldest first. A post carrying the author's own
 * Bullish/Bearish tag becomes a call directly. Untagged posts go to the
 * classifier, or stay pending when none is configured.
 */
export async function classifyPending(db: Db, opts: { classify?: ClassifyFn; limit: number }) {
  const pending = await db
    .select({ id: posts.id, authorId: posts.authorId, text: posts.text, postTime: posts.postTime, declaredTag: posts.declaredTag })
    .from(posts)
    .where(eq(posts.classStatus, "pending"))
    .orderBy(posts.postTime)
    .limit(opts.limit);

  let classified = 0;
  let callsCreated = 0;
  for (const post of pending) {
    const tagged = await db.select({ symbol: coins.symbol }).from(postCoins).innerJoin(coins, eq(coins.id, postCoins.coinId)).where(eq(postCoins.postId, post.id)).orderBy(postCoins.position);
    if (tagged.length === 0) {
      await db.update(posts).set({ classStatus: "unclassified" }).where(eq(posts.id, post.id));
      continue;
    }

    // The author's own Bullish/Bearish tag is the call: no model is asked to second-guess it.
    if (post.declaredTag || !opts.classify) {
      if (!post.declaredTag) continue; // untagged: stays pending until a classifier is configured
      await db.update(posts).set({ classStatus: "classified" }).where(eq(posts.id, post.id));
      classified++;
      const id = await createCallForPost(db, { postId: post.id, authorId: post.authorId, postTime: post.postTime, direction: post.declaredTag, directionSource: "declared_tag", specificity: null });
      if (id !== null) callsCreated++;
      continue;
    }

    const c = await opts.classify({ text: post.text, taggedSymbols: tagged.map((t) => t.symbol), declaredTag: post.declaredTag ?? null });
    await db
      .update(posts)
      .set({
        classStatus: c.status,
        callProbability: c.callProbability,
        newsProbability: c.newsRepostProbability,
        pBullish: c.directionProbabilities?.bullish ?? null,
        pBearish: c.directionProbabilities?.bearish ?? null,
        pNeutral: c.directionProbabilities?.neutral ?? null,
        specificity: c.specificity,
      })
      .where(eq(posts.id, post.id));
    if (c.status === "classified") classified++;
    if (c.isCall && c.direction && c.directionSource) {
      const id = await createCallForPost(db, { postId: post.id, authorId: post.authorId, postTime: post.postTime, direction: c.direction, directionSource: c.directionSource, specificity: c.specificity });
      if (id !== null) callsCreated++;
    }
  }
  return { classified, callsCreated };
}

/* -------------------------------------------------------------------- grader */

export interface GradeStats {
  graded: number;
  missing: number;
  skipped: number;
  authorsUpdated: number;
}

/** Grade every call whose horizon has closed and that has no outcome yet. */
export async function gradeOnce(
  db: Db,
  opts: {
    now?: Date;
    recordRun?: boolean;
    /** When given, missing exit prices are fetched from CMC price history. */
    cmc?: (onReceipt: (r: ApiReceipt) => Promise<void>) => CmcClient;
    /** Grade only these calls (used right after a post link is checked). */
    callIds?: number[];
    /** Attribute price fetches to this run when the grader does not record its own (recordRun: false). */
    receiptRunId?: number;
  } = {},
): Promise<GradeStats> {
  const now = opts.now ?? new Date();
  const runId = opts.recordRun === false ? null : await startRun(db, "grade", now);
  const stats: GradeStats = { graded: 0, missing: 0, skipped: 0, authorsUpdated: 0 };
  const touchedAuthors = new Set<number>();
  const priceRunId = runId ?? opts.receiptRunId ?? null;
  const cmc = opts.cmc && priceRunId !== null ? opts.cmc(receiptWriter(db, priceRunId)) : null;

  for (const horizon of HORIZONS) {
    const due = await db
      .select({ id: calls.id, coinId: calls.coinId, authorId: calls.authorId, direction: calls.direction, postTime: calls.postTime, entryPrice: calls.entryPrice, btcEntryPrice: calls.btcEntryPrice, timeErrorMs: posts.timeErrorMs })
      .from(calls)
      .innerJoin(posts, eq(posts.id, calls.postId))
      .leftJoin(outcomes, and(eq(outcomes.callId, calls.id), eq(outcomes.horizon, horizon.key)))
      .where(and(isNull(outcomes.callId), lte(calls.postTime, new Date(now.getTime() - horizon.ms)), opts.callIds ? inArray(calls.id, opts.callIds) : undefined))
      .limit(500);

    if (cmc) {
      const wants = due.filter((c) => c.entryPrice !== null && horizonAllowed(horizon.ms, c.timeErrorMs)).flatMap((c) => {
        const at = new Date(c.postTime.getTime() + horizon.ms);
        return c.coinId === BTC_ID ? [{ coinId: c.coinId, at }] : [{ coinId: c.coinId, at }, { coinId: BTC_ID, at }];
      });
      await ensurePrices(db, cmc, wants, priceRunId, now);
    }

    for (const call of due) {
      if (!horizonAllowed(horizon.ms, call.timeErrorMs)) {
        await db.insert(outcomes).values({ callId: call.id, horizon: horizon.key, status: "skipped", gradedAt: now }).onConflictDoNothing();
        stats.skipped++;
        continue;
      }
      const exitAt = new Date(call.postTime.getTime() + horizon.ms);
      const exit = call.entryPrice === null ? null : await nearestPrice(db, call.coinId, exitAt);

      if (call.entryPrice === null || !exit) {
        // Wait for a late snapshot only while one could still arrive.
        const stillPossible = call.entryPrice !== null && now.getTime() < exitAt.getTime() + GRADING.snapshotToleranceMs;
        if (stillPossible) continue;
        await db.insert(outcomes).values({ callId: call.id, horizon: horizon.key, status: "missing", gradedAt: now }).onConflictDoNothing();
        stats.missing++;
        continue;
      }

      const btcExit = call.coinId === BTC_ID || call.btcEntryPrice === null ? null : await nearestPrice(db, BTC_ID, exitAt);
      const o = gradeCall({
        horizon: horizon.key,
        direction: call.direction,
        entryPrice: call.entryPrice,
        exitPrice: exit.priceUsd,
        btcEntryPrice: btcExit ? call.btcEntryPrice : null,
        btcExitPrice: btcExit?.priceUsd ?? null,
      });
      await db
        .insert(outcomes)
        .values({
          callId: call.id,
          horizon: horizon.key,
          status: "graded",
          exitPrice: o.exitPrice,
          exitPriceAt: exit.at,
          rawReturnPct: o.rawReturnPct,
          directionalReturnPct: o.directionalReturnPct,
          alphaVsBtcPct: o.alphaVsBtcPct,
          result: o.result,
          gradedAt: now,
        })
        .onConflictDoNothing();
      stats.graded++;
      touchedAuthors.add(call.authorId);
    }
  }

  if (touchedAuthors.size > 0) {
    await recomputeStats(db, [...touchedAuthors], now);
    stats.authorsUpdated = touchedAuthors.size;
  }
  if (runId !== null) await finishRun(db, runId, stats as unknown as Record<string, unknown>, undefined, now);
  return stats;
}

/** Rebuild author_stats for the given authors at every horizon. */
export async function recomputeStats(db: Db, authorIds: number[], now: Date = new Date()) {
  if (authorIds.length === 0) return;
  const rows = await db
    .select({ authorId: calls.authorId, horizon: outcomes.horizon, result: outcomes.result, directionalReturnPct: outcomes.directionalReturnPct, alphaVsBtcPct: outcomes.alphaVsBtcPct })
    .from(outcomes)
    .innerJoin(calls, eq(calls.id, outcomes.callId))
    .where(and(inArray(calls.authorId, authorIds), eq(outcomes.status, "graded")));

  const totals = await db
    .select({ authorId: calls.authorId, totalCalls: sql<number>`count(*)::int`, totalLikes: sql<number>`coalesce(sum(${posts.likeCount}), 0)::int` })
    .from(calls)
    .innerJoin(posts, eq(posts.id, calls.postId))
    .where(inArray(calls.authorId, authorIds))
    .groupBy(calls.authorId);
  const totalsBy = new Map(totals.map((t) => [t.authorId, t]));

  for (const authorId of authorIds) {
    for (const horizon of HORIZONS) {
      const mine = rows.filter((r) => r.authorId === authorId && r.horizon === horizon.key);
      const record = buildAuthorRecord(mine.map((r) => ({ result: r.result!, directionalReturnPct: r.directionalReturnPct!, alphaVsBtcPct: r.alphaVsBtcPct })));
      const values = {
        authorId,
        horizon: horizon.key,
        graded: record.graded,
        hits: record.hits,
        misses: record.misses,
        flats: record.flats,
        hitRate: record.hitRate,
        wilsonLower: record.wilsonLower,
        wilsonUpper: record.wilsonUpper,
        meanReturnPct: record.meanDirectionalReturnPct,
        meanAlphaPct: record.meanAlphaPct,
        totalCalls: totalsBy.get(authorId)?.totalCalls ?? 0,
        totalLikes: totalsBy.get(authorId)?.totalLikes ?? 0,
        updatedAt: now,
      };
      const { authorId: _a, horizon: _h, ...set } = values;
      await db.insert(authorStats).values(values).onConflictDoUpdate({ target: [authorStats.authorId, authorStats.horizon], set });
    }
  }
}

/* --------------------------------------------------------- price history */

const CLUSTER_SPAN_MS = 6 * HOUR;
const PAD_MS = 10 * 60_000;

/**
 * Make sure a stored price exists near each requested (coin, time), fetching
 * CMC 5-minute price history for whatever is missing. Requests are grouped into
 * windows of at most six hours so one call covers many posts. Coins returned
 * by CMC are added to `coins`, which also validates the coin ids a post tags.
 */
export async function ensurePrices(
  db: Db,
  cmc: CmcClient,
  wants: { coinId: number; at: Date }[],
  runId: number | null,
  /** The run's "now": the window never reaches past it. */
  now: Date = new Date(),
): Promise<{ calls: number; points: number }> {
  const missing: { coinId: number; at: Date }[] = [];
  const seen = new Set<string>();
  for (const w of wants) {
    const key = `${w.coinId}:${Math.floor(w.at.getTime() / 300_000)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!(await nearestPrice(db, w.coinId, w.at))) missing.push(w);
  }
  missing.sort((a, b) => a.at.getTime() - b.at.getTime());

  let calls = 0;
  let points = 0;
  for (let i = 0; i < missing.length; ) {
    const start = missing[i]!.at.getTime();
    const group: typeof missing = [];
    while (i < missing.length && missing[i]!.at.getTime() - start <= CLUSTER_SPAN_MS) group.push(missing[i++]!);
    const ids = [...new Set(group.map((g) => g.coinId))];
    const end = group.at(-1)!.at.getTime();
    try {
      const res = await cmc.quotesHistorical(ids, new Date(start - PAD_MS), new Date(Math.min(end + PAD_MS, now.getTime())));
      calls++;
      const rows = Object.values(res.data.data);
      if (rows.length > 0) {
        await db
          .insert(coins)
          .values(rows.map((r) => ({ id: r.id, symbol: r.symbol, name: typeof r.name === "string" ? r.name : null, slug: typeof r.slug === "string" ? r.slug : null })))
          .onConflictDoNothing();
      }
      const snaps = rows.flatMap((r) =>
        r.quotes.flatMap((q) => {
          const price = q.quote.USD?.price;
          const at = new Date(q.timestamp);
          return typeof price === "number" && price > 0 && !Number.isNaN(at.getTime()) ? [{ coinId: r.id, at, priceUsd: price, runId }] : [];
        }),
      );
      for (let j = 0; j < snaps.length; j += 500) await db.insert(priceSnapshots).values(snaps.slice(j, j + 500)).onConflictDoNothing();
      points += snaps.length;
    } catch (e) {
      // The receipt records the refusal; those prices stay missing rather than guessed.
      if (!(e instanceof CmcError)) throw e;
    }
  }
  return { calls, points };
}

/* ------------------------------------------------------ posts checked by link */

export type CheckStatus = "created" | "existing" | "not_a_call" | "pending_classification" | "unknown_coin" | "no_coin";

export interface CheckResult {
  status: CheckStatus;
  postId: string;
  callId: number | null;
  creditsUsed: number;
}

/**
 * Record one post read from its CoinMarketCap link, and grade it as far as time allows.
 *
 * The post comes from CMC's own page, fetched by our server, so its author, coins,
 * tag and exact time are not user-supplied. A post already stored is returned as
 * it is: nothing is refetched or changed. Prices around the post (at it, 1h and 24h
 * before) and at each horizon already passed come from CMC price history, so an old
 * post is graded at once with the prices a live recorder would have seen.
 */
export async function ingestPost(
  db: Db,
  input: {
    post: PagePost;
    cmc: (onReceipt: (r: ApiReceipt) => Promise<void>) => CmcClient;
    classify?: ClassifyFn;
    now?: Date;
  },
): Promise<CheckResult> {
  const { post } = input;
  const now = input.now ?? new Date();
  const result: CheckResult = { status: "created", postId: post.postId, callId: null, creditsUsed: 0 };

  const existing = await findCallState(db, post.postId);
  if (existing) {
    // Keep the author's public profile figures current; the post itself is never changed.
    await db.update(authors).set({ displayName: post.nickname, followers: post.followers, avatarUrl: post.avatarUrl }).where(eq(authors.handle, post.handle));
    // A re-check is also the moment to grade horizons that have come due since (the scheduler runs only daily).
    if (existing.callId !== null && (await hasDueHorizon(db, existing.callId, now))) {
      const runId = await startRun(db, "ingest", now);
      const write = receiptWriter(db, runId);
      const graded = await gradeOnce(db, {
        now,
        recordRun: false,
        callIds: [existing.callId],
        cmc: () =>
          input.cmc(async (r) => {
            result.creditsUsed += r.creditCount ?? 0;
            await write(r);
          }),
        receiptRunId: runId,
      });
      await finishRun(db, runId, { ...result, ...existing, ...graded } as unknown as Record<string, unknown>, undefined, now);
    }
    return { ...result, ...existing };
  }
  if (post.coinIds.length === 0) return { ...result, status: "no_coin" };

  const runId = await startRun(db, "ingest", now);
  const writeReceipt = receiptWriter(db, runId);
  const cmcFor = (onReceipt: (r: ApiReceipt) => Promise<void>) =>
    input.cmc(async (r) => {
      result.creditsUsed += r.creditCount ?? 0;
      await onReceipt(r);
    });
  const cmc = cmcFor(writeReceipt);

  try {
    const mainCoin = post.coinIds[0]!;
    // Prices at the post and 1h / 24h before it (for the "late call" check), for the coin and for BTC.
    const wants = [0, HOUR, 24 * HOUR].flatMap((back) => {
      const at = new Date(post.postTime.getTime() - back);
      return [{ coinId: mainCoin, at }, { coinId: BTC_ID, at }];
    });
    await ensurePrices(db, cmc, wants, runId, now);

    const knownCoins = new Set((await db.select({ id: coins.id }).from(coins).where(inArray(coins.id, post.coinIds))).map((c) => c.id));
    if (!knownCoins.has(mainCoin)) {
      await finishRun(db, runId, { ...result, status: "unknown_coin" } as unknown as Record<string, unknown>, undefined, now);
      return { ...result, status: "unknown_coin" };
    }

    const [author] = await db
      .insert(authors)
      .values({ nickname: post.handle, handle: post.handle, displayName: post.nickname, followers: post.followers, avatarUrl: post.avatarUrl })
      .onConflictDoUpdate({ target: authors.nickname, set: { handle: post.handle, displayName: post.nickname, followers: post.followers, avatarUrl: post.avatarUrl } })
      .returning({ id: authors.id });
    const inserted = await db
      .insert(posts)
      .values({
        id: post.postId,
        authorId: author!.id,
        text: post.text,
        postTime: post.postTime,
        likeCount: post.likes,
        commentCount: post.comments,
        declaredTag: post.declaredTag,
        source: "link",
        timeErrorMs: 0,
        firstSeenAt: now,
        firstSeenRunId: runId,
      })
      .onConflictDoNothing()
      .returning({ id: posts.id });
    if (inserted.length === 0) {
      // Someone else checked the same post a moment ago.
      await finishRun(db, runId, { ...result, status: "existing" } as unknown as Record<string, unknown>, undefined, now);
      return { ...result, ...((await findCallState(db, post.postId)) ?? { status: "existing" as const }) };
    }
    const coinRows = post.coinIds.filter((id) => knownCoins.has(id)).map((coinId, position) => ({ postId: post.postId, coinId, position }));
    await db.insert(postCoins).values(coinRows).onConflictDoNothing();

    await classifyPending(db, { classify: input.classify, limit: 5 });
    const state = (await findCallState(db, post.postId)) ?? { status: "pending_classification" as const, callId: null };
    Object.assign(result, state, { status: state.status === "existing" ? "created" : state.status });

    if (result.callId !== null) {
      await gradeOnce(db, { now, cmc: (onReceipt) => cmcFor(onReceipt), callIds: [result.callId] });
    }
    await finishRun(db, runId, result as unknown as Record<string, unknown>, undefined, now);
    return result;
  } catch (e) {
    await finishRun(db, runId, result as unknown as Record<string, unknown>, e instanceof Error ? e.message : String(e), now);
    throw e;
  }
}

/** True when a horizon of this call has passed and has no outcome row yet. */
async function hasDueHorizon(db: Db, callId: number, now: Date): Promise<boolean> {
  const [call] = await db.select({ postTime: calls.postTime }).from(calls).where(eq(calls.id, callId)).limit(1);
  if (!call) return false;
  const done = new Set((await db.select({ horizon: outcomes.horizon }).from(outcomes).where(eq(outcomes.callId, callId))).map((o) => o.horizon));
  return HORIZONS.some((h) => call.postTime.getTime() + h.ms <= now.getTime() && !done.has(h.key));
}

/** What we already know about a post: its call, or why it has none. Null if the post is new. */
async function findCallState(db: Db, postId: string): Promise<{ status: CheckStatus; callId: number | null } | null> {
  const [row] = await db.select({ classStatus: posts.classStatus, callId: calls.id }).from(posts).leftJoin(calls, eq(calls.postId, posts.id)).where(eq(posts.id, postId)).limit(1);
  if (!row) return null;
  if (row.callId !== null) return { status: "existing", callId: row.callId };
  return { status: row.classStatus === "classified" ? "not_a_call" : "pending_classification", callId: null };
}

/* ------------------------------------------------------------ price now */

export interface CurrentPrice {
  priceUsd: number;
  at: Date;
}

/**
 * The latest price of each coin, for "price now" on call pages.
 *
 * A stored snapshot no older than `maxAgeMs` is reused; the rest are fetched in
 * one `quotes/latest` call and stored, so however many people open a page, a coin
 * costs at most one credit per `maxAgeMs`. If CMC refuses, the newest stored
 * price is returned with its own time, never a guess.
 */
export async function currentPrices(
  db: Db,
  cmc: ((onReceipt: (r: ApiReceipt) => Promise<void>) => CmcClient) | null,
  coinIds: number[],
  opts: { now?: Date; maxAgeMs?: number } = {},
): Promise<Map<number, CurrentPrice>> {
  const now = opts.now ?? new Date();
  const maxAgeMs = opts.maxAgeMs ?? 5 * 60_000;
  const ids = [...new Set(coinIds)].slice(0, 50);
  const out = new Map<number, CurrentPrice>();
  if (ids.length === 0) return out;

  const latest = await db
    .select({ coinId: priceSnapshots.coinId, at: sql<Date>`max(${priceSnapshots.at})`.mapWith(priceSnapshots.at) })
    .from(priceSnapshots)
    .where(and(inArray(priceSnapshots.coinId, ids), lte(priceSnapshots.at, now)))
    .groupBy(priceSnapshots.coinId);
  for (const row of latest) {
    const [snap] = await db.select({ priceUsd: priceSnapshots.priceUsd }).from(priceSnapshots).where(and(eq(priceSnapshots.coinId, row.coinId), eq(priceSnapshots.at, row.at))).limit(1);
    if (snap) out.set(row.coinId, { priceUsd: snap.priceUsd, at: row.at });
  }

  const stale = ids.filter((id) => {
    const p = out.get(id);
    return !p || now.getTime() - p.at.getTime() > maxAgeMs;
  });
  if (stale.length === 0 || !cmc) return out;

  // One run per fetch, so the snapshots and the receipt share a run id: a call page that
  // later uses one of these prices (e.g. as an exit price) can link the quote behind it.
  const runId = await startRun(db, "ingest", now);
  try {
    const client = cmc(receiptWriter(db, runId));
    const quotes = await client.quotesLatest(stale);
    const rows = quotes.data.prices.flatMap((q) => (typeof q.priceUsd === "number" && q.priceUsd > 0 ? [{ coinId: q.id, at: now, priceUsd: q.priceUsd, runId }] : []));
    if (rows.length > 0) await db.insert(priceSnapshots).values(rows).onConflictDoNothing();
    for (const r of rows) out.set(r.coinId, { priceUsd: r.priceUsd, at: r.at });
    await finishRun(db, runId, { prices: rows.length }, undefined, now);
  } catch (e) {
    await finishRun(db, runId, {}, e instanceof Error ? e.message : String(e), now);
    if (!(e instanceof CmcError)) throw e;
  }
  return out;
}
