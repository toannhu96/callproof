/**
 * Every tunable number lives here so the methodology page, the tests and the
 * pipeline all read the same values.
 */

export const HORIZONS = [
  { key: "1h", ms: 60 * 60 * 1000 },
  { key: "24h", ms: 24 * 60 * 60 * 1000 },
  { key: "7d", ms: 7 * 24 * 60 * 60 * 1000 },
] as const;

export type HorizonKey = (typeof HORIZONS)[number]["key"];

/** Horizon used for headline hit rates and the leaderboard. */
export const PRIMARY_HORIZON: HorizonKey = "24h";

export const GRADING = {
  /**
   * A price snapshot may stand in for "the price at time T" only if it was
   * taken within this window. Outside it the outcome is recorded as missing,
   * never guessed.
   */
  snapshotToleranceMs: 20 * 60 * 1000,
  /** Moves smaller than this are noise: neither a hit nor a miss. */
  flatBandPct: 0.25,
} as const;

export const CLASSIFIER = {
  model: "gpt-6-luna",
  /**
   * Provisional thresholds. They must be re-fitted with `pnpm eval` against
   * the hand-labelled set in /eval before any accuracy claim is published.
   */
  minCallProbability: 0.6,
  maxNewsRepostProbability: 0.5,
  minDirectionConfidence: 0.55,
} as const;

export const LEADERBOARD = {
  /** Authors with fewer graded calls are listed but not ranked. */
  minGradedCalls: 10,
  /** z for a 95% Wilson interval. */
  wilsonZ: 1.96,
} as const;

export const VERDICT = {
  /** Author must have at least this many graded calls to earn FOLLOW or FADE. */
  minRecord: 10,
  /** Wilson lower bound above which a record counts as good. */
  followLowerBound: 0.55,
  /** Wilson upper bound below which a record counts as reliably wrong. */
  fadeUpperBound: 0.4,
  /** A call made after the price already ran this far in its direction is late. */
  lateDriftPct24h: 12,
  lateDriftPct1h: 5,
} as const;

export const RECORDER = {
  topCoins: 30,
  /** The live API rejects anything above 5 ("limit must be an integer between 1 and 5"). */
  trendingTokens: 5,
  /** Hard stop: never spend more than this share of the daily credit budget. */
  maxDailyCreditShare: 0.9,
} as const;
