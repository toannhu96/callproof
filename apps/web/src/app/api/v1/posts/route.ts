import { fetchPostPage, parsePostPage, parsePostRef, PostPageError } from "@tr/core";
import { ingestPost } from "@tr/db";
import { classifier, cmcFactory } from "@/lib/cmc";
import { clockOverride, db, json, rateLimited } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BODY_BYTES = 2 * 1024;

const MESSAGES: Record<string, string> = {
  invalid_link: "That is not a CoinMarketCap Community post link. It should look like https://coinmarketcap.com/community/post/381218535",
  not_found: "CoinMarketCap has no post with that id, or it was removed.",
  blocked: "CoinMarketCap is not answering our requests right now. Try again in a minute.",
  network: "Could not reach CoinMarketCap. Try again in a minute.",
  unreadable: "CoinMarketCap returned a page we could not read.",
  rate_limited: "Too many checks from your network. Wait a minute and try again.",
  not_configured: "This deployment has no CoinMarketCap key, so it cannot price posts.",
};

const fail = (request: Request, error: string, status: number) => json({ ok: false, error, message: MESSAGES[error] ?? "Something went wrong." }, request, { status, cache: "no-store" });

/**
 * Check one CoinMarketCap Community post by its link.
 *
 * Our server reads the public post page once (as a link preview would), takes the
 * author, coins, tag and exact time from CoinMarketCap's own data, prices the post
 * from CMC price history and grades every horizon already passed. Only the post id
 * is taken from the request; the page fetched is always the canonical CMC URL.
 */
export async function POST(request: Request) {
  if (rateLimited(request, Number(process.env.TR_CHECKS_PER_MINUTE) || 10)) return fail(request, "rate_limited", 429);
  const cmc = cmcFactory();
  if (!cmc) return fail(request, "not_configured", 503);

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return fail(request, "invalid_link", 413);
  let url: unknown;
  try {
    url = (JSON.parse(raw) as { url?: unknown }).url;
  } catch {
    return fail(request, "invalid_link", 400);
  }
  const postId = typeof url === "string" ? parsePostRef(url) : null;
  if (!postId) return fail(request, "invalid_link", 400);

  try {
    const html = await fetchPostPage(postId, { base: process.env.CMC_WEB_BASE || undefined });
    const post = parsePostPage(html, postId);
    const result = await ingestPost(await db(), { post, cmc, classify: classifier(), now: clockOverride(request) });
    return json({ ok: true, ...result }, request, { cache: "no-store" });
  } catch (e) {
    if (e instanceof PostPageError) return fail(request, e.code, e.code === "not_found" ? 404 : 502);
    console.error("post check failed", postId, e);
    return fail(request, "check_failed", 500);
  }
}
