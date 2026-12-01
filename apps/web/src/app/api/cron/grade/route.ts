import { gradeOnce } from "@tr/db";
import { cmcFactory } from "@/lib/cmc";
import { clockOverride, db, isAuthorizedCron } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Grade every call whose horizon has closed. Called hourly; makes no external requests. */
export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) return Response.json({ error: "unauthorized" }, { status: 401 });
  try {
    return Response.json({ ok: true, stats: await gradeOnce(await db(), { now: clockOverride(request), cmc: cmcFactory() ?? undefined }) });
  } catch (e) {
    return Response.json({ ok: false, error: e instanceof Error ? e.message : "grader failed" }, { status: 500 });
  }
}
