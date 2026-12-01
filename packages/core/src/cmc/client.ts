import { createHash } from "node:crypto";
import type { z } from "zod";
import { keyInfoSchema, listingsLatestSchema, postsResponseSchema, quotesHistoricalSchema, quotesLatestSchema, trendingTokensSchema } from "./schemas";

const BASE_URL = "https://pro-api.coinmarketcap.com";

/** One row per HTTP call: enough to show a judge the exact request behind a number. */
export interface ApiReceipt {
  endpoint: string;
  params: Record<string, string>;
  httpStatus: number;
  errorCode: string | null;
  creditCount: number | null;
  bodySha256: string;
  elapsedMs: number;
  attempts: number;
  fetchedAt: Date;
}

export class CmcError extends Error {
  constructor(
    message: string,
    readonly kind: "http" | "schema" | "network" | "plan",
    readonly receipt: ApiReceipt | null,
  ) {
    super(message);
    this.name = "CmcError";
  }
}

export interface CmcClientOptions {
  apiKey: string;
  /** Override the API host, e.g. a local stand-in server in end-to-end tests. */
  baseUrl?: string;
  fetch?: typeof fetch;
  onReceipt?: (receipt: ApiReceipt) => void | Promise<void>;
  maxAttempts?: number;
  /** Base delay for exponential backoff; tests set this to 0. */
  backoffMs?: number;
  timeoutMs?: number;
}

const RETRYABLE = new Set([429, 500, 502, 503, 504]);
/**
 * CMC error codes that retrying cannot fix: problems with the key or plan.
 * 1001 invalid key, 1002 missing key, 1003 plan needs payment, 1004 plan expired
 * (seen live with HTTP 402), 1005 key required, 1006 endpoint not in plan,
 * 1007 key disabled, 1013/1014 outside the plan's data window.
 */
const PLAN_ERRORS = new Set(["1001", "1002", "1003", "1004", "1005", "1006", "1007", "1013", "1014"]);

/** True when the key itself cannot be used (as opposed to one endpoint being outside the plan). */
export function isKeyUnusable(error: unknown): boolean {
  return error instanceof CmcError && error.kind === "plan" && ["1001", "1002", "1003", "1004", "1005", "1007"].includes(error.receipt?.errorCode ?? "");
}

export function createCmcClient(options: CmcClientOptions) {
  const doFetch = options.fetch ?? fetch;
  const maxAttempts = options.maxAttempts ?? 3;
  const backoffMs = options.backoffMs ?? 1500;

  async function get<S extends z.ZodType>(endpoint: string, params: Record<string, string | number | undefined>, schema: S): Promise<{ data: z.infer<S>; receipt: ApiReceipt }> {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(params)) if (v !== undefined) clean[k] = String(v);
    const url = `${options.baseUrl ?? BASE_URL}${endpoint}?${new URLSearchParams(clean)}`;

    let lastError: CmcError | null = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const started = Date.now();
      let res: Response;
      let text: string;
      try {
        res = await doFetch(url, {
          headers: { "X-CMC_PRO_API_KEY": options.apiKey, Accept: "application/json" },
          signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
        });
        text = await res.text();
      } catch (cause) {
        lastError = new CmcError(`network error calling ${endpoint}: ${String(cause)}`, "network", null);
        if (attempt < maxAttempts) await sleep(backoffMs * 2 ** (attempt - 1));
        continue;
      }

      let json: unknown = null;
      try {
        json = JSON.parse(text);
      } catch {
        // Some refusals are HTML, not JSON; the receipt still records them.
      }
      const status = (json as { status?: { error_code?: unknown; credit_count?: unknown; error_message?: unknown } } | null)?.status;
      const apiMessage = typeof status?.error_message === "string" && status.error_message ? `: ${status.error_message}` : "";
      const errorCode = status?.error_code == null ? null : String(status.error_code);
      const receipt: ApiReceipt = {
        endpoint,
        params: clean,
        httpStatus: res.status,
        errorCode,
        creditCount: typeof status?.credit_count === "number" ? status.credit_count : null,
        bodySha256: createHash("sha256").update(text).digest("hex"),
        elapsedMs: Date.now() - started,
        attempts: attempt,
        fetchedAt: new Date(),
      };
      await options.onReceipt?.(receipt);

      if (res.ok && errorCode !== null && errorCode !== "0") {
        // CMC can answer HTTP 200 with a non-zero error_code.
        throw new CmcError(`${endpoint} returned error_code ${errorCode}${apiMessage}`, PLAN_ERRORS.has(errorCode) ? "plan" : "http", receipt);
      }
      if (!res.ok) {
        const kind = errorCode && PLAN_ERRORS.has(errorCode) ? "plan" : "http";
        lastError = new CmcError(`${endpoint} returned HTTP ${res.status} (error_code ${errorCode ?? "none"})${apiMessage}`, kind, receipt);
        if (kind === "plan" || !RETRYABLE.has(res.status) || attempt === maxAttempts) throw lastError;
        await sleep(backoffMs * 2 ** (attempt - 1));
        continue;
      }

      const parsed = schema.safeParse(json);
      if (!parsed.success) {
        throw new CmcError(`${endpoint} response did not match the expected shape: ${parsed.error.issues[0]?.message ?? "unknown"}`, "schema", receipt);
      }
      return { data: parsed.data, receipt };
    }
    throw lastError ?? new CmcError(`${endpoint} failed`, "network", null);
  }

  return {
    get,
    /** Latest Community posts for one coin. 0 credits. */
    postsLatest: (coinId: number, lastScore?: string) => get("/v1/content/posts/latest", { id: coinId, last_score: lastScore }, postsResponseSchema),
    postsTop: (coinId: number, lastScore?: string) => get("/v1/content/posts/top", { id: coinId, last_score: lastScore }, postsResponseSchema),
    /** Community trending tokens. Not in the Startup plan (error 1006). */
    trendingTokens: (limit: number) => get("/v1/community/trending/token", { limit }, trendingTokensSchema),
    /** Coins trending on CMC overall. In the Startup plan. */
    trendingLatest: (limit: number) => get("/v1/cryptocurrency/trending/latest", { limit }, trendingTokensSchema),
    /** Price history for several coins in one call (1 credit per 100 points). */
    quotesHistorical: (coinIds: number[], start: Date, end: Date, interval = "5m") =>
      get("/v3/cryptocurrency/quotes/historical", { id: coinIds.join(","), time_start: start.toISOString(), time_end: end.toISOString(), interval, convert: "USD" }, quotesHistoricalSchema),
    listingsLatest: (limit: number) => get("/v3/cryptocurrency/listings/latest", { limit, sort: "market_cap" }, listingsLatestSchema),
    /** One batched call for every tracked coin. */
    quotesLatest: (coinIds: number[]) => get("/v3/cryptocurrency/quotes/latest", { id: coinIds.join(","), convert: "USD" }, quotesLatestSchema),
    keyInfo: () => get("/v1/key/info", {}, keyInfoSchema),
  };
}

export type CmcClient = ReturnType<typeof createCmcClient>;

function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

/** A copy-pasteable command that reproduces a receipt with the reader's own key. */
export function receiptToCurl(receipt: Pick<ApiReceipt, "endpoint" | "params">): string {
  const query = new URLSearchParams(receipt.params).toString();
  return `curl -sS -H "X-CMC_PRO_API_KEY: $CMC_PRO_API_KEY" "${BASE_URL}${receipt.endpoint}${query ? `?${query}` : ""}"`;
}

/** Trending tokens arrive in an undocumented shape; pull out whatever coin ids are present. */
export function extractCoinIds(data: unknown): number[] {
  const ids = new Set<number>();
  const visit = (node: unknown, depth: number) => {
    if (depth > 4 || node === null || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach((n) => visit(n, depth + 1));
    const obj = node as Record<string, unknown>;
    const id = obj.cryptocurrency_id ?? obj.crypto_id ?? obj.id;
    if (typeof id === "number" && Number.isInteger(id) && id > 0) ids.add(id);
    for (const v of Object.values(obj)) if (typeof v === "object") visit(v, depth + 1);
  };
  visit(data, 0);
  return [...ids];
}
