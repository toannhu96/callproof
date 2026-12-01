import "server-only";
import { timingSafeEqual } from "node:crypto";
import { getDb } from "@tr/db";

export async function db() {
  return (await getDb()).db;
}

/**
 * Cron routes accept Vercel Cron's `Authorization: Bearer <CRON_SECRET>` only.
 * With no secret configured the routes are closed, never open.
 */
export function isAuthorizedCron(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const ALLOWED_ORIGINS = new Set(["https://coinmarketcap.com", process.env.NEXT_PUBLIC_SITE_URL ?? ""].filter(Boolean));

/** CORS for the public read API: the Community page (where the extension runs) and our own site. */
export function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get("origin") ?? "";
  const allowed = ALLOWED_ORIGINS.has(origin) || origin.startsWith("chrome-extension://") || origin.startsWith("moz-extension://");
  // Chrome asks before a public page (coinmarketcap.com) may call a private address,
  // e.g. this API on localhost during development. Answer only for allowed origins.
  const privateNetwork = allowed && request.headers.get("access-control-request-private-network") === "true";
  return {
    ...(allowed ? { "Access-Control-Allow-Origin": origin } : {}),
    ...(privateNetwork ? { "Access-Control-Allow-Private-Network": "true" } : {}),
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
}

/** Public, short-lived caching so repeated extension lookups hit the CDN, not the database. */
export const PUBLIC_CACHE = "public, s-maxage=60, stale-while-revalidate=300";

export function json(data: unknown, request: Request, init: { status?: number; cache?: string } = {}) {
  return Response.json(data, { status: init.status ?? 200, headers: { ...corsHeaders(request), "Cache-Control": init.cache ?? PUBLIC_CACHE } });
}

/**
 * Small in-memory token bucket per IP. It limits bursts from one instance;
 * the CDN cache in front of these routes absorbs ordinary load.
 */
const buckets = new Map<string, { tokens: number; at: number }>();
export function rateLimited(request: Request, perMinute = 120): boolean {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const now = Date.now();
  const bucket = buckets.get(ip) ?? { tokens: perMinute, at: now };
  bucket.tokens = Math.min(perMinute, bucket.tokens + ((now - bucket.at) / 60_000) * perMinute);
  bucket.at = now;
  if (bucket.tokens < 1) {
    buckets.set(ip, bucket);
    return true;
  }
  bucket.tokens -= 1;
  buckets.set(ip, bucket);
  if (buckets.size > 5000) buckets.clear();
  return false;
}

/**
 * End-to-end tests only: lets a cron call say what time it is, so the suite can
 * record, wait an "hour" and grade in seconds. Off unless TR_ALLOW_CLOCK_OVERRIDE=1,
 * and cron routes still require CRON_SECRET. Never set this in production.
 */
export function clockOverride(request: Request): Date | undefined {
  if (process.env.TR_ALLOW_CLOCK_OVERRIDE !== "1") return undefined;
  const raw = new URL(request.url).searchParams.get("now");
  if (!raw) return undefined;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? undefined : d;
}
