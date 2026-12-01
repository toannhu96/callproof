import { z } from "zod";

/**
 * Posts reported by the browser extension from the CMC Community page.
 *
 * The Startup API plan has no Community endpoints, so the extension is the
 * source of posts. The page shows only a relative age ("· 2h", "· Nov 17"),
 * never an exact time, so every post time carries an error bound.
 */

export const MAX_OBSERVATIONS_PER_REQUEST = 50;

export const observationSchema = z.object({
  postId: z.string().regex(/^\d{1,20}$/),
  handle: z.string().min(1).max(64).regex(/^[A-Za-z0-9_.\-]+$/),
  displayName: z.string().max(80).nullable().optional(),
  coinIds: z.array(z.number().int().positive()).min(1).max(10),
  declaredTag: z.enum(["bullish", "bearish"]).nullable().optional(),
  /** The age text exactly as the page shows it, e.g. "2h" or "Nov 17". */
  ageText: z.string().min(1).max(24),
  /** CMC's Influence Score as shown on the card. */
  influenceScore: z.number().nonnegative().max(1e7).nullable().optional(),
  excerpt: z.string().max(600).default(""),
});

export type Observation = z.infer<typeof observationSchema>;

export const observationsRequestSchema = z.object({
  observations: z.array(observationSchema).min(1).max(MAX_OBSERVATIONS_PER_REQUEST),
});

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export interface ParsedAge {
  postTime: Date;
  /** Half-width of the window the true post time lies in. */
  errorMs: number;
}

/**
 * Turn the page's relative age into a time, measured from when the server
 * received the report (the viewer's clock is never trusted).
 *
 *   "45s" / "just now"  -> within a minute
 *   "12m", "15 minutes" -> ±30 s (the page rounds to whole minutes)
 *   "3h"                -> ±30 min
 *   "2d"                -> ±12 h
 *   "Nov 17" / "Nov 17, 2025" -> that calendar day, ±14 h (day plus time zone)
 */
export function parseAge(raw: string, now: Date): ParsedAge | null {
  const text = raw.replace(/^[·\s]+/, "").trim().toLowerCase();
  if (text === "just now" || text === "now") return { postTime: now, errorMs: MIN };

  // Short ("15m", "4h") and spelled-out ("15 minutes", seen live 2026-12-01) forms.
  const rel = /^(\d{1,3})\s*(s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?)(?:\s+ago)?$/.exec(text);
  if (rel) {
    const n = Number(rel[1]);
    const unit = rel[2]![0];
    const size = unit === "s" ? 1000 : unit === "m" ? MIN : unit === "h" ? HOUR : DAY;
    return { postTime: new Date(now.getTime() - n * size - size / 2), errorMs: Math.max(size / 2, 30_000) };
  }

  const abs = /^([a-z]{3})[a-z]*\s+(\d{1,2})(?:,?\s+(\d{4}))?$/.exec(text);
  if (abs) {
    const month = MONTHS.indexOf(abs[1]!);
    const day = Number(abs[2]);
    if (month < 0 || day < 1 || day > 31) return null;
    let year = abs[3] ? Number(abs[3]) : now.getUTCFullYear();
    let t = Date.UTC(year, month, day, 12);
    // Without a year, a date "in the future" belongs to last year.
    if (!abs[3] && t > now.getTime() + DAY) t = Date.UTC(--year, month, day, 12);
    if (t > now.getTime() + DAY) return null;
    return { postTime: new Date(Math.min(t, now.getTime())), errorMs: 14 * HOUR };
  }
  return null;
}

/**
 * A horizon is graded only if the post-time uncertainty is small next to it:
 * at most a quarter of the horizon. So "3h ago" posts (±30 min) get 24h and 7d
 * grades but no 1h grade; date-only posts (±14 h) get only the 7d grade.
 */
export function horizonAllowed(horizonMs: number, timeErrorMs: number): boolean {
  return timeErrorMs <= horizonMs / 4;
}
