import { z } from "zod";
import { getBadges } from "@tr/db";
import { corsHeaders, db, json, rateLimited } from "@/lib/server";

export const dynamic = "force-dynamic";

const list = (max: number) =>
  z
    .string()
    .max(8000)
    .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(z.string().min(1).max(120)).max(max));

const query = z.object({ authors: list(100).optional(), posts: list(200).optional() });

export function OPTIONS(request: Request) {
  return new Response(null, { status: 204, headers: corsHeaders(request) });
}

/** Track records for a batch of author nicknames and verdicts for a batch of post ids. */
export async function GET(request: Request) {
  if (rateLimited(request)) return json({ error: "rate_limited" }, request, { status: 429, cache: "no-store" });
  const url = new URL(request.url);
  const parsed = query.safeParse({ authors: url.searchParams.get("authors") ?? undefined, posts: url.searchParams.get("posts") ?? undefined });
  if (!parsed.success) return json({ error: "invalid_query" }, request, { status: 400, cache: "no-store" });
  const data = await getBadges(await db(), parsed.data.authors ?? [], parsed.data.posts ?? []);
  return json(data, request);
}
