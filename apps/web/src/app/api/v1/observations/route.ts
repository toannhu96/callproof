import { observationsRequestSchema } from "@tr/core";
import { ingestObservations } from "@tr/db";
import { classifier, cmcFactory } from "@/lib/cmc";
import { clockOverride, corsHeaders, db, json, rateLimited } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BODY_BYTES = 64 * 1024;

export function OPTIONS(request: Request) {
  return new Response(null, { status: 204, headers: { ...corsHeaders(request), "Access-Control-Allow-Methods": "GET, POST, OPTIONS" } });
}

/**
 * Posts the browser extension saw on the CMC Community page. The Startup API
 * plan has no Community endpoints, so this is where posts come from.
 * Only public post data is accepted; nothing about the viewer is sent or stored.
 */
export async function POST(request: Request) {
  if (rateLimited(request, 20)) return json({ error: "rate_limited" }, request, { status: 429, cache: "no-store" });
  const cmc = cmcFactory();
  if (!cmc) return json({ error: "not_configured" }, request, { status: 503, cache: "no-store" });

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return json({ error: "too_large" }, request, { status: 413, cache: "no-store" });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "invalid_json" }, request, { status: 400, cache: "no-store" });
  }
  const parsed = observationsRequestSchema.safeParse(body);
  if (!parsed.success) return json({ error: "invalid_observations", issues: parsed.error.issues.slice(0, 5).map((i) => i.path.join(".")) }, request, { status: 400, cache: "no-store" });

  try {
    const stats = await ingestObservations(await db(), { observations: parsed.data.observations, cmc, classify: classifier(), now: clockOverride(request) });
    return json({ ok: true, accepted: stats.accepted, duplicates: stats.duplicates, rejected: stats.rejected, callsCreated: stats.callsCreated }, request, { cache: "no-store" });
  } catch {
    return json({ ok: false, error: "ingest_failed" }, request, { status: 500, cache: "no-store" });
  }
}
