import { getDataMode, getOverview } from "@tr/db";
import { db, json } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Liveness and freshness: is the recorder running, and on what kind of data? */
export async function GET(request: Request) {
  try {
    const d = await db();
    const [mode, overview] = await Promise.all([getDataMode(d), getOverview(d)]);
    const last = overview.lastRecordRun;
    return json(
      {
        ok: true,
        dataMode: mode,
        posts: overview.posts,
        calls: overview.calls,
        graded24h: overview.graded,
        lastRecorderRun: last ? { startedAt: last.startedAt, finishedAt: last.finishedAt, error: last.error } : null,
      },
      request,
      { cache: "no-store" },
    );
  } catch {
    return json({ ok: false }, request, { status: 503, cache: "no-store" });
  }
}
