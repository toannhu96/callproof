/**
 * Phase 0 probes. Run once with a real key:
 *
 *   CMC_PRO_API_KEY=... pnpm probe
 *
 * Each probe answers one design question from the plan and saves the raw
 * response under /fixtures so tests and FEEDBACK.md can cite it. The key is
 * read from the environment and never written anywhere.
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parsePostTime, readDeclaredTag } from "../src";

const key = process.env.CMC_PRO_API_KEY;
if (!key) {
  console.error("Set CMC_PRO_API_KEY first. Nothing was called.");
  process.exit(1);
}

const FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures");
const BASE = "https://pro-api.coinmarketcap.com";

interface ProbeResult {
  name: string;
  question: string;
  answer: string;
  httpStatus: number | null;
  errorCode: string | null;
  credits: number | null;
}
const results: ProbeResult[] = [];

async function call(path: string, init?: RequestInit): Promise<{ status: number; json: any; text: string }> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { "X-CMC_PRO_API_KEY": key!, Accept: "application/json", ...(init?.headers ?? {}) },
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON refusal */
  }
  return { status: res.status, json, text };
}

async function save(name: string, text: string) {
  await mkdir(FIXTURES, { recursive: true });
  await writeFile(resolve(FIXTURES, `${name}.json`), text);
}

async function probe(name: string, question: string, path: string, judge: (r: { status: number; json: any }) => string, init?: RequestInit) {
  try {
    const r = await call(path, init);
    await save(name, r.text);
    results.push({
      name,
      question,
      answer: judge(r),
      httpStatus: r.status,
      errorCode: r.json?.status?.error_code == null ? null : String(r.json.status.error_code),
      credits: r.json?.status?.credit_count ?? null,
    });
    return r;
  } catch (e) {
    results.push({ name, question, answer: `request failed: ${String(e)}`, httpStatus: null, errorCode: null, credits: null });
    return null;
  }
}

const ok = (r: { status: number; json: any }) => r.status === 200 && String(r.json?.status?.error_code ?? "0") === "0";
const why = (r: { json: any }) => (r.json?.status?.error_message ? ` (${r.json.status.error_message})` : "");

await probe("key-info", "Which plan and credit limits does this key have?", "/v1/key/info", (r) =>
  ok(r)
    ? `daily limit ${r.json.data?.plan?.credit_limit_daily ?? "n/a"}, monthly limit ${r.json.data?.plan?.credit_limit_monthly ?? "n/a"}${r.json.status?.notice ? ` | NOTICE: ${r.json.status.notice}` : ""}`
    : "refused",
);

const posts = await probe("posts-latest-btc", "Does posts/latest work on this plan?", "/v1/content/posts/latest?id=1", (r) =>
  ok(r) ? `yes, ${r.json.data?.list?.length ?? 0} posts` : "NO: recorder cannot start on this plan" + why(r),
);

const list: any[] = posts?.json?.data?.list ?? [];
if (list.length > 0) {
  const first = list[0];
  const tags = list.map((p) => readDeclaredTag(p)).filter(Boolean).length;
  results.push({
    name: "post-fields",
    question: "Which fields does a post carry? Is there a bullish/bearish tag or a stable author id?",
    answer: `post keys: ${Object.keys(first).sort().join(", ")} | owner keys: ${Object.keys(first.owner ?? {}).sort().join(", ")} | posts with a readable tag: ${tags}/${list.length}`,
    httpStatus: null,
    errorCode: null,
    credits: null,
  });

  // How far back does the cursor go? Walk up to 20 pages and stop early if it stalls.
  let cursor: string | undefined = posts!.json.data.last_score;
  let oldest = Math.min(...list.map((p) => parsePostTime(String(p.post_time)) ?? Infinity));
  let pages = 1;
  const seen = new Set<string>(list.map((p) => p.post_id));
  while (cursor && pages < 20) {
    const r = await call(`/v1/content/posts/latest?id=1&last_score=${encodeURIComponent(cursor)}`);
    const page: any[] = r.json?.data?.list ?? [];
    const fresh = page.filter((p) => !seen.has(p.post_id));
    if (fresh.length === 0) break;
    fresh.forEach((p) => seen.add(p.post_id));
    oldest = Math.min(oldest, ...fresh.map((p) => parsePostTime(String(p.post_time)) ?? Infinity));
    cursor = r.json.data.last_score;
    pages++;
    await new Promise((res) => setTimeout(res, 400));
  }
  const hours = Number.isFinite(oldest) ? ((Date.now() - oldest) / 3_600_000).toFixed(1) : "unknown";
  results.push({
    name: "posts-depth",
    question: "How far back does the last_score cursor page?",
    answer: `${pages} pages, ${seen.size} posts, oldest ${hours} hours ago${pages >= 20 ? " (stopped at the 20-page probe limit; history goes further)" : ""}`,
    httpStatus: null,
    errorCode: null,
    credits: null,
  });
}

await probe("posts-top-btc", "Does posts/top work on this plan?", "/v1/content/posts/top?id=1", (r) => (ok(r) ? `yes, ${r.json.data?.list?.length ?? 0} posts` : "no" + why(r)));
await probe("community-trending-token", "Does community trending tokens work, and what shape is it?", "/v1/community/trending/token?limit=5", (r) =>
  ok(r) ? `yes; data is ${Array.isArray(r.json.data) ? `an array of ${r.json.data.length}` : typeof r.json.data}` : "no",
);
await probe("quotes-latest", "Does batched quotes/latest work?", "/v3/cryptocurrency/quotes/latest?id=1,1027&convert=USD", (r) => (ok(r) ? "yes" : "no" + why(r)));

const dayAgo = new Date(Date.now() - 24 * 3_600_000).toISOString();
await probe(
  "quotes-historical",
  "Can we fetch historical quotes (needed to grade backfilled posts)?",
  `/v3/cryptocurrency/quotes/historical?id=1&time_start=${dayAgo}&interval=1h&count=5`,
  (r) => (ok(r) ? "yes: backfilled posts can be graded" : "NO: grade only from our own snapshots" + why(r)),
);

await probe(
  "holders-kol-pepe",
  "Does the holders list return KOL-tagged wallets?",
  "/v1/dex/holders/list",
  (r) => (ok(r) ? `${r.json.data?.holders?.length ?? 0} KOL-tagged holders for PEPE on Ethereum` : "no" + why(r)),
  { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tokenAddress: "0x6982508145454ce325ddbe47a25d4ec3d2311933", platform: "ethereum", tag: "tag_kol" }) },
);

const report = { ranAt: new Date().toISOString(), keyFingerprint: createHash("sha256").update(key).digest("hex").slice(0, 8), results };
await save("_probe-report", JSON.stringify(report, null, 2));
console.table(results.map(({ name, answer, httpStatus, errorCode, credits }) => ({ name, httpStatus, errorCode, credits, answer })));
console.log(`\nRaw responses saved to ${FIXTURES}. Copy the answers into FEEDBACK.md.`);
