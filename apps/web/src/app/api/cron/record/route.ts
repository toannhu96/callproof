import { classifyPost, CmcError, createCmcClient, isKeyUnusable, RECORDER } from "@tr/core";
import { getCreditsUsedSince, recordOnce } from "@tr/db";
import { clockOverride, db, isAuthorizedCron } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** One recorder pass. Called by the scheduler every five minutes. */
export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const cmcKey = process.env.CMC_PRO_API_KEY;
  if (!cmcKey) return Response.json({ error: "CMC_PRO_API_KEY is not configured" }, { status: 503 });

  const d = await db();

  // Credit guard: stop before the daily budget is exhausted rather than discover it by failing.
  const dailyBudget = Number(process.env.CMC_DAILY_CREDIT_BUDGET ?? 0);
  if (dailyBudget > 0) {
    const used = await getCreditsUsedSince(d, new Date(new Date().setUTCHours(0, 0, 0, 0)));
    if (used >= dailyBudget * RECORDER.maxDailyCreditShare) {
      return Response.json({ skipped: "daily credit budget reached", used, dailyBudget });
    }
  }

  const openaiKey = process.env.OPENAI_API_KEY;
  try {
    const stats = await recordOnce(d, {
      cmc: (onReceipt) => createCmcClient({ apiKey: cmcKey, onReceipt, baseUrl: process.env.CMC_API_BASE || undefined }),
      classify: openaiKey ? (post) => classifyPost(post, { apiKey: openaiKey, baseUrl: process.env.OPENAI_API_BASE || undefined }) : undefined,
      now: clockOverride(request),
    });
    return Response.json({ ok: true, classifier: openaiKey ? "decisions-api" : "declared-tags-only", stats });
  } catch (e) {
    if (isKeyUnusable(e)) {
      const err = e as CmcError;
      return Response.json(
        { ok: false, error: "CoinMarketCap refused the API key", errorCode: err.receipt?.errorCode, httpStatus: err.receipt?.httpStatus, detail: err.message },
        { status: 503 },
      );
    }
    return Response.json({ ok: false, error: e instanceof Error ? e.message : "recorder failed" }, { status: 500 });
  }
}
