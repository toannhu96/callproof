import { z } from "zod";

/**
 * Schemas follow the published CoinMarketCap docs. Fields the docs do not
 * promise are optional, and unknown fields are kept (`loose`) so Phase 0 probes
 * can reveal extras such as a bullish/bearish tag without a code change.
 */

const numberish = z.union([z.number(), z.string()]).transform((v) => Number(v));

export const statusSchema = z
  .object({
    timestamp: z.string().optional(),
    error_code: z.union([z.number(), z.string()]),
    error_message: z.string().nullable().optional(),
    credit_count: z.number().optional(),
  })
  .loose();

export const postSchema = z
  .object({
    post_id: z.string(),
    owner: z.object({ nickname: z.string(), avatar_url: z.string().optional() }).loose(),
    text_content: z.string().default(""),
    comment_count: numberish.optional(),
    like_count: numberish.optional(),
    post_time: z.string(),
    language_code: z.string().optional(),
    currencies: z
      .array(z.object({ id: z.number(), symbol: z.string(), slug: z.string().optional() }).loose())
      .default([]),
  })
  .loose();

export type CmcPost = z.infer<typeof postSchema>;

export const postsResponseSchema = z.object({
  data: z.object({ list: z.array(postSchema).default([]), last_score: z.string().optional() }).loose(),
  status: statusSchema,
});

const latestQuoteCoin = z
  .object({
    id: z.number(),
    symbol: z.string(),
    name: z.string().optional(),
    slug: z.string().optional(),
    // v3 (live, 2026-12-01): an array of { id, symbol: "USD", price }. Older versions: keyed by currency.
    quote: z.union([
      z.array(z.object({ symbol: z.string(), price: z.number().nullable() }).loose()),
      z.record(z.string(), z.object({ price: z.number().nullable() }).loose()),
    ]),
  })
  .loose();

export interface LatestPrice {
  id: number;
  symbol: string;
  name: string | null;
  slug: string | null;
  priceUsd: number | null;
}

/** /v3/cryptocurrency/quotes/latest. Normalised to one row per coin with its USD price. */
export const quotesLatestSchema = z
  .object({ data: z.union([z.array(latestQuoteCoin), z.record(z.string(), latestQuoteCoin)]), status: statusSchema })
  .transform((res) => {
    const coins = Array.isArray(res.data) ? res.data : Object.values(res.data);
    const prices: LatestPrice[] = coins.map((c) => {
      const usd = Array.isArray(c.quote) ? c.quote.find((q) => q.symbol === "USD") : c.quote.USD;
      return { id: c.id, symbol: c.symbol, name: c.name ?? null, slug: c.slug ?? null, priceUsd: usd?.price ?? null };
    });
    return { prices, status: res.status };
  });

export const listingsLatestSchema = z.object({
  data: z.array(z.object({ id: z.number(), symbol: z.string(), name: z.string(), slug: z.string().optional() }).loose()),
  status: statusSchema,
});

export const keyInfoSchema = z.object({
  data: z
    .object({
      plan: z.object({ credit_limit_daily: z.number().nullable().optional(), credit_limit_monthly: z.number().nullable().optional() }).loose(),
      usage: z
        .object({
          current_day: z.object({ credits_used: z.number().optional(), credits_left: z.number().nullable().optional() }).loose().optional(),
          current_month: z.object({ credits_used: z.number().optional(), credits_left: z.number().nullable().optional() }).loose().optional(),
        })
        .loose(),
    })
    .loose(),
  status: statusSchema,
});

/** Trending tokens: the docs do not pin the shape, so accept any list of objects carrying an id. */
export const trendingTokensSchema = z.object({
  data: z.unknown(),
  status: statusSchema,
});

/**
 * `post_time` is documented as a string and has been seen elsewhere as epoch
 * milliseconds, epoch seconds or ISO 8601. Returns Unix ms, or null if unreadable.
 */
export function parsePostTime(raw: string): number | null {
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    const n = Number(trimmed);
    return n < 1e12 ? n * 1000 : n;
  }
  const t = Date.parse(trimmed);
  return Number.isNaN(t) ? null : t;
}

/** Pull a bullish/bearish tag off a post if the API turns out to expose one. */
export function readDeclaredTag(post: Record<string, unknown>): "bullish" | "bearish" | null {
  for (const key of ["bullish", "sentiment", "trend", "bullish_or_bearish", "direction"]) {
    const v = post[key];
    if (v === true) return "bullish";
    if (v === false) return "bearish";
    if (typeof v === "string") {
      const s = v.toLowerCase();
      if (s.includes("bull")) return "bullish";
      if (s.includes("bear")) return "bearish";
    }
    // Numeric codes are ambiguous until a probe shows what they mean: never guess.
  }
  return null;
}

/** /v3/cryptocurrency/quotes/historical, keyed by coin id (shape checked live on 2026-12-01). */
export const quotesHistoricalSchema = z.object({
  data: z.record(
    z.string(),
    z
      .object({
        id: z.number(),
        symbol: z.string(),
        quotes: z.array(z.object({ timestamp: z.string(), quote: z.record(z.string(), z.object({ price: z.number().nullable() }).loose()) }).loose()).default([]),
      })
      .loose(),
  ),
  status: statusSchema,
});
