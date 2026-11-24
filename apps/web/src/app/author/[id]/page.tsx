import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { HORIZONS, LEADERBOARD } from "@tr/core";
import { getAuthor, getAuthorCalls } from "@tr/db";
import { CallCard } from "@/components/call-card";
import { Avatar, Card, EmptyState, HitRate, Stat, TextLink } from "@/components/ui";
import { compact, pct, signedPct } from "@/lib/format";
import { db } from "@/lib/server";

async function load(idParam: string) {
  const id = Number(idParam);
  if (!Number.isInteger(id) || id <= 0) return null;
  return getAuthor(await db(), id);
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const data = await load((await params).id);
  // Raised here, before streaming starts, so the response status is a real 404.
  if (!data) notFound();
  return { title: data.author.nickname, description: `Graded call record of ${data.author.nickname} on CoinMarketCap Community.` };
}

export default async function AuthorPage({ params }: { params: Promise<{ id: string }> }) {
  const data = await load((await params).id);
  if (!data) notFound();
  const { author, stats, byCoin } = data;
  const calls = await getAuthorCalls(await db(), author.id, 50);
  const primary = stats.find((s) => s.horizon === "24h");
  const decided = (primary?.hits ?? 0) + (primary?.misses ?? 0);
  const ranked = decided >= LEADERBOARD.minGradedCalls;

  return (
    <>
      <header className="mb-6 flex items-center gap-4">
        <Avatar name={author.nickname} size={56} />
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold tracking-tight">{author.nickname}</h1>
          <p className="text-sm text-ink-2">
            <TextLink href={`https://coinmarketcap.com/community/profile/${encodeURIComponent(author.nickname)}/`} external>
              Profile on CoinMarketCap
            </TextLink>
          </p>
        </div>
      </header>

      {!ranked ? (
        <p className="mb-4 rounded-lg bg-warn-soft px-4 py-3 text-sm text-warn">
          {decided === 0 ? "None of this author's calls has been graded yet." : `Only ${decided} graded ${decided === 1 ? "call" : "calls"}: fewer than the ${LEADERBOARD.minGradedCalls} needed to rank. Treat the hit rate as provisional.`}
        </p>
      ) : null}

      <section aria-label="Record after 24 hours" className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Hit rate (24h)" value={pct(primary?.hitRate)} sub={`${primary?.hits ?? 0} of ${decided} graded`} />
        <Stat label="Plausible range" value={primary?.wilsonLower != null && primary.wilsonUpper != null ? `${pct(primary.wilsonLower)}–${pct(primary.wilsonUpper)}` : "–"} sub="95% interval" />
        <Stat label="Avg vs BTC" value={signedPct(primary?.meanAlphaPct)} sub="per call, 24h" />
        <Stat label="Likes on calls" value={compact(primary?.totalLikes ?? 0)} sub={`${primary?.totalCalls ?? calls.length} calls`} />
      </section>

      <div className="mb-8 grid gap-4 sm:grid-cols-2">
        <Card className="p-4">
          <h2 className="mb-2 text-base font-semibold">By horizon</h2>
          <table className="w-full text-sm">
            <thead className="text-left text-xs tracking-wide text-ink-3 uppercase">
              <tr>
                <th scope="col" className="py-1 font-medium">
                  After
                </th>
                <th scope="col" className="py-1 text-right font-medium">
                  Hit rate
                </th>
                <th scope="col" className="py-1 text-right font-medium">
                  Avg result
                </th>
              </tr>
            </thead>
            <tbody>
              {HORIZONS.map((h) => {
                const s = stats.find((x) => x.horizon === h.key);
                return (
                  <tr key={h.key} className="border-t border-border">
                    <th scope="row" className="py-1.5 text-left font-normal">
                      {h.key}
                    </th>
                    <td className="py-1.5 text-right">
                      <HitRate hits={s?.hits ?? 0} decided={(s?.hits ?? 0) + (s?.misses ?? 0)} />
                    </td>
                    <td className="py-1.5 text-right">{signedPct(s?.meanReturnPct)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
        <Card className="p-4">
          <h2 className="mb-2 text-base font-semibold">By coin (24h)</h2>
          {byCoin.length === 0 ? (
            <p className="text-sm text-ink-3">No graded calls yet.</p>
          ) : (
            <table className="w-full text-sm">
              <tbody>
                {byCoin
                  .sort((a, b) => b.hits + b.misses - (a.hits + a.misses))
                  .slice(0, 6)
                  .map((c) => (
                    <tr key={c.symbol} className="border-t border-border first:border-0">
                      <th scope="row" className="py-1.5 text-left font-medium">
                        {c.symbol}
                      </th>
                      <td className="py-1.5 text-right">
                        <HitRate hits={c.hits} decided={c.hits + c.misses} minForConfidence={5} />
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      <h2 className="mb-3 text-lg font-semibold">Call ledger</h2>
      {calls.length === 0 ? (
        <EmptyState title="No calls recorded">
          <p>This author has posts on record, but none was classified as a price call.</p>
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {calls.map((item) => (
            <li key={item.callId}>
              <CallCard item={item} showAuthor={false} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
