import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { GRADING, HORIZONS, REASON_TEXT, receiptToCurl, type VerdictReason } from "@tr/core";
import { getCall } from "@tr/db";
import { Avatar, Card, Change, CoinTag, DirectionChip, ResultChip, TextLink, Time, VerdictChip } from "@/components/ui";
import { cmcPostUrl, usd, utc } from "@/lib/format";
import { pricesNow } from "@/lib/prices";
import { db } from "@/lib/server";

async function load(idParam: string) {
  const id = Number(idParam);
  if (!Number.isInteger(id) || id <= 0) return null;
  return getCall(await db(), id);
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const c = await load((await params).id);
  // Raised here, before streaming starts, so the response status is a real 404.
  if (!c) notFound();
  return { title: `${c.nickname} on ${c.symbol}`, description: `Evidence for one graded call on ${c.symbol}.` };
}

export default async function CallPage({ params }: { params: Promise<{ id: string }> }) {
  const c = await load((await params).id);
  if (!c) notFound();
  const isDemo = c.postId.startsWith("demo-");
  const reasons = (c.verdictRow?.reasons ?? []) as VerdictReason[];
  const now = isDemo ? undefined : (await pricesNow([c.coinId])).get(c.coinId);
  const sincePost = now && c.call.entryPrice ? ((now.priceUsd - c.call.entryPrice) / c.call.entryPrice) * 100 : null;
  // The same move seen from the call's side: a fall is good for a bearish call.
  const sincePostForCall = sincePost === null ? null : c.direction === "bullish" ? sincePost : -sincePost;

  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-3 text-xs font-medium text-ink-3">
        <Link href="/" className="font-semibold text-accent hover:underline">
          Feed
        </Link>{" "}
        / Call #{c.callId}
      </nav>

      <h1 className="mb-4 text-[25px] leading-tight font-bold">
        {c.nickname}'s {c.direction} call on {c.symbol}
      </h1>

      <Card className="mb-6 p-5">
        <div className="flex items-center gap-3">
          <Avatar name={c.nickname} src={c.avatarUrl} size={44} />
          <div className="min-w-0">
            <Link href={`/author/${c.authorId}`} className="font-bold hover:text-accent">
              {c.displayName ?? c.nickname}
            </Link>
            {c.displayName ? <span className="ml-2 text-sm text-ink-3">@{c.nickname}</span> : null}
            <div className="text-sm">
              <Time date={c.postTime} errorMs={c.post.timeErrorMs} /> <span className="text-ink-3">· {c.post.timeErrorMs > 0 ? "about " : ""}{utc(c.postTime)}</span>
            </div>
          </div>
        </div>
        {c.post.text.length > 420 ? (
          <details className="group mt-4">
            <summary className="cursor-pointer list-none">
              <blockquote className="line-clamp-4 border-l-2 border-border pl-4 text-[15px] break-words whitespace-pre-line group-open:line-clamp-none">{c.post.text}</blockquote>
              <span className="mt-1 inline-block pl-4 text-sm font-semibold text-accent group-open:hidden">Show the full post</span>
            </summary>
          </details>
        ) : (
          <blockquote className="mt-4 border-l-2 border-border pl-4 text-[15px] break-words whitespace-pre-line">{c.post.text}</blockquote>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <CoinTag id={c.coinId} symbol={c.symbol} />
          <DirectionChip direction={c.direction} />
          <span className="text-sm text-ink-3">{c.directionSource === "declared_tag" ? "Direction from the Bullish/Bearish tag CoinMarketCap shows on the post" : "Direction read from the text by the classifier"}</span>
        </div>
        {c.post.source === "link" ? (
          <p className="mt-3 text-sm text-ink-3">Read from the post&apos;s CoinMarketCap page when someone checked its link. Author, coins, tag and time are CoinMarketCap&apos;s own data; the time is exact.</p>
        ) : null}
        {c.post.source === "extension" ? (
          <p className="mt-3 text-sm text-ink-3">
            Reported by an earlier version of CallProof from the public Community page, which showed the post as &ldquo;{c.post.ageText}&rdquo; old. The post time is derived from that, so it is accurate to ±{c.post.timeErrorMs >= 3_600_000 ? `${Math.round(c.post.timeErrorMs / 3_600_000)} h` : `${Math.round(c.post.timeErrorMs / 60_000)} min`}; horizons shorter than four times that are not graded.
          </p>
        ) : null}
        {!isDemo ? (
          <p className="mt-3 text-sm">
            <TextLink href={cmcPostUrl(c.postId)} external>
              Original post on CoinMarketCap
            </TextLink>
          </p>
        ) : null}
      </Card>

      <div className="mb-6 grid gap-4 md:grid-cols-2">
        <Card className="p-5">
          <h2 className="text-base font-bold">Verdict when posted</h2>
          <div className="mt-2">
            <VerdictChip verdict={c.verdictRow?.label ?? null} />
          </div>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-ink-2">
            {reasons.length > 0 ? reasons.map((r) => <li key={r}>{REASON_TEXT[r] ?? r}</li>) : <li>No verdict was recorded for this call.</li>}
          </ul>
          <p className="mt-3 text-sm text-ink-3">Issued from the author's record as it stood at the time, by fixed rules. No model chose this label.</p>
          <dl className="num mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
            <dt className="text-ink-3">Move in the hour before</dt>
            <dd className="text-right">
              <Change value={c.call.drift1hPct} />
            </dd>
            <dt className="text-ink-3">Move in the 24h before</dt>
            <dd className="text-right">
              <Change value={c.call.drift24hPct} />
            </dd>
            {c.post.specificity !== null ? (
              <>
                <dt className="text-ink-3">Specificity (0–3)</dt>
                <dd className="text-right">{c.post.specificity.toFixed(1)}</dd>
              </>
            ) : null}
            {c.post.callProbability !== null ? (
              <>
                <dt className="text-ink-3">Call probability</dt>
                <dd className="text-right">{c.post.callProbability.toFixed(2)}</dd>
              </>
            ) : null}
          </dl>
        </Card>

        <Card className="p-5">
          <h2 className="text-base font-bold">What happened</h2>
          <p className="num mt-2 text-sm text-ink-2">
            Price at post: <strong className="text-ink">{usd(c.call.entryPrice)}</strong>
            {c.call.entryPriceAt ? <span className="text-ink-3"> (snapshot at {utc(c.call.entryPriceAt)})</span> : <span className="text-ink-3"> (no snapshot close enough to the post time)</span>}
          </p>
          <table className="cmc-table mt-2">
            <thead>
              <tr>
                <th scope="col">After</th>
                <th scope="col" className="r">
                  Price
                </th>
                <th scope="col" className="r">
                  For the call
                </th>
                <th scope="col" className="r">
                  vs BTC
                </th>
                <th scope="col" className="r">
                  Outcome
                </th>
              </tr>
            </thead>
            <tbody>
              {HORIZONS.map((h) => {
                const o = c.outcomes.find((x) => x.horizon === h.key);
                return (
                  <tr key={h.key}>
                    <th scope="row" className="text-left">
                      {h.key}
                    </th>
                    <td className="r">{usd(o?.exitPrice)}</td>
                    <td className="r">
                      <Change value={o?.directionalReturnPct} />
                    </td>
                    <td className="r">
                      <Change value={o?.alphaVsBtcPct} />
                    </td>
                    <td className="r">
                      <ResultChip status={o?.status ?? null} result={o?.result ?? null} />
                    </td>
                  </tr>
                );
              })}
              {now ? (
                <tr>
                  <th scope="row" className="text-left">
                    Now
                  </th>
                  <td className="r font-semibold">{usd(now.priceUsd)}</td>
                  <td className="r">
                    <Change value={sincePostForCall} />
                  </td>
                  <td className="r text-ink-3">–</td>
                  <td className="r text-xs text-ink-3">not a grade</td>
                </tr>
              ) : null}
            </tbody>
          </table>
          {now ? (
            <p className="num mt-3 flex flex-wrap items-center gap-x-2 text-sm text-ink-2">
              {c.symbol} price now: <strong className="text-ink">{usd(now.priceUsd)}</strong>
              <span>
                ({sincePost !== null ? `${sincePost >= 0 ? "up" : "down"} ${Math.abs(sincePost).toFixed(1)}% since the post` : "no price at post"})
              </span>
              <span className="text-ink-3">·</span>
              <span className="inline-flex items-center gap-1">
                so far for this call: <Change value={sincePostForCall} />
              </span>
              <span className="text-xs text-ink-3">
                from <code className="font-mono">/v3/cryptocurrency/quotes/latest</code>, as of {utc(now.at)}, refreshed at most every 5 minutes
              </span>
            </p>
          ) : null}
          <p className="mt-3 text-sm text-ink-3">"For the call" is the coin's move in the call's direction (a fall counts as a gain for a bearish call); within ±{GRADING.flatBandPct}% it counts as flat, neither hit nor miss. "vs BTC" subtracts the same stance on Bitcoin over the same window.</p>
        </Card>
      </div>

      <section aria-labelledby="receipts-title">
        <h2 id="receipts-title" className="text-lg font-bold">
          Receipts
        </h2>
        <p className="mt-1 mb-3 max-w-prose text-sm text-ink-2">The CoinMarketCap API calls behind the numbers above. Run any command with your own key to check it; the hash is the SHA-256 of the response body we received.</p>
        {c.receipts.length === 0 ? (
          <Card className="p-4 text-sm text-ink-3">No receipts are linked to this call.</Card>
        ) : (
          <>
          <p className="num mb-3 text-sm font-semibold text-ink-2">
            {c.receipts.length} CoinMarketCap API {c.receipts.length === 1 ? "call" : "calls"} · {c.receipts.reduce((n, r) => n + (r.creditCount ?? 0), 0)} credits
          </p>
          <ul className="space-y-3">
            {c.receipts.map((r) => (
              <li key={r.id}>
                <Card className="p-4 text-sm">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <code className="font-mono font-semibold break-all">{r.endpoint}</code>
                    <span className="num text-ink-3">
                      HTTP {r.httpStatus} · {r.creditCount ?? 0} {r.creditCount === 1 ? "credit" : "credits"} · {r.elapsedMs} ms · {utc(r.fetchedAt)}
                    </span>
                    {r.params.demo === "true" ? <span className="rounded bg-warn-soft px-1.5 py-0.5 text-xs font-semibold text-warn">Demo: not a real call</span> : null}
                  </div>
                  <pre className="mt-2 rounded-lg bg-surface-2 p-3 font-mono text-xs break-all whitespace-pre-wrap" tabIndex={0}>
                    {receiptToCurl(r)}
                  </pre>
                  <p className="mt-2 font-mono text-xs break-all text-ink-3">sha256 {r.bodySha256}</p>
                </Card>
              </li>
            ))}
          </ul>
          </>
        )}
      </section>
    </>
  );
}
