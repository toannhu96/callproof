import type { Metadata } from "next";
import Link from "next/link";
import { HORIZONS, LEADERBOARD, PRIMARY_HORIZON, type HorizonKey } from "@tr/core";
import { getLeaderboard } from "@tr/db";
import { PopularityScatter } from "@/components/scatter";
import { Avatar, Card, EmptyState, PageHeader } from "@/components/ui";
import { compact, pct, signedPct } from "@/lib/format";
import { db } from "@/lib/server";

export const metadata: Metadata = { title: "Leaderboard", description: "CMC Community authors ranked by how often their calls were right, not by likes." };

export default async function LeaderboardPage({ searchParams }: { searchParams: Promise<{ horizon?: string }> }) {
  const params = await searchParams;
  const horizon: HorizonKey = HORIZONS.find((h) => h.key === params.horizon)?.key ?? PRIMARY_HORIZON;
  const rows = await getLeaderboard(await db(), horizon);
  const withRate = rows.filter((r) => r.hitRate !== null);
  const ranked = rows.filter((r) => r.ranked);

  return (
    <>
      <PageHeader
        title="Most influential vs most right"
        lead={`Authors ranked by the lower bound of their hit rate, so a long, consistent record beats a short lucky one. An author needs ${LEADERBOARD.minGradedCalls} graded calls to be ranked.`}
      />

      <nav aria-label="Grading horizon" className="mb-6 inline-flex gap-1 rounded-lg border border-border bg-surface p-1">
        {HORIZONS.map((h) => (
          <Link
            key={h.key}
            href={h.key === PRIMARY_HORIZON ? "/leaderboard" : `/leaderboard?horizon=${h.key}`}
            aria-current={h.key === horizon ? "page" : undefined}
            className={`rounded-md px-3 py-1 text-sm font-medium ${h.key === horizon ? "bg-accent-soft text-accent" : "text-ink-2 hover:text-ink"}`}
          >
            After {h.key}
          </Link>
        ))}
      </nav>

      {withRate.length === 0 ? (
        <EmptyState title="No graded calls at this horizon yet">
          <p>A call is graded once its {horizon} window has closed. Check back after the first windows close.</p>
        </EmptyState>
      ) : (
        <>
          <Card className="mb-8 p-4">
            <h2 className="mb-1 text-base font-semibold">Does popularity track accuracy?</h2>
            <p className="mb-3 text-sm text-ink-2">Each dot is one author. If influence went with accuracy, dots would rise to the right.</p>
            <PopularityScatter
              measure={withRate.some((r) => r.influenceScore !== null) ? "Influence Score" : "Total likes on the author's calls"}
              points={withRate.map((r) => ({ id: r.authorId, name: r.nickname, likes: r.influenceScore ?? r.totalLikes, hitRate: r.hitRate!, decided: r.hits + r.misses, ranked: r.ranked }))}
            />
          </Card>

          <h2 id="leaderboard-table" className="mb-3 scroll-mt-4 text-lg font-semibold">
            {ranked.length} ranked {ranked.length === 1 ? "author" : "authors"}, {rows.length - ranked.length} not yet ranked
          </h2>
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[44rem] text-sm">
              <caption className="sr-only">Authors ordered by the lower bound of their hit rate at the {horizon} horizon.</caption>
              <thead className="text-left text-xs tracking-wide text-ink-3 uppercase">
                <tr className="border-b border-border">
                  <th scope="col" className="px-4 py-2 font-medium">
                    #
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Author
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    Hit rate
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium" title="95% Wilson interval: the range the true hit rate plausibly lies in.">
                    Plausible range
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    Graded
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium" title="Average result of following the call, minus the same stance on Bitcoin.">
                    Avg vs BTC
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    Influence
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.authorId} className={`border-b border-border last:border-0 ${r.ranked ? "" : "text-ink-3"}`}>
                    <td className="px-4 py-2.5">{r.ranked ? i + 1 : <span title="Too few graded calls to rank">–</span>}</td>
                    <th scope="row" className="px-4 py-2.5 text-left font-normal">
                      <Link href={`/author/${r.authorId}`} className="inline-flex items-center gap-2 font-medium text-ink hover:underline">
                        <Avatar name={r.nickname} size={24} />
                        {r.nickname}
                      </Link>
                    </th>
                    <td className="px-4 py-2.5 text-right font-semibold">{pct(r.hitRate)}</td>
                    <td className="px-4 py-2.5 text-right">{r.wilsonLower !== null && r.wilsonUpper !== null ? `${pct(r.wilsonLower)}–${pct(r.wilsonUpper)}` : "–"}</td>
                    <td className="px-4 py-2.5 text-right">
                      {r.hits}/{r.hits + r.misses}
                    </td>
                    <td className="px-4 py-2.5 text-right">{signedPct(r.meanAlphaPct)}</td>
                    <td className="px-4 py-2.5 text-right">{r.influenceScore !== null ? r.influenceScore.toFixed(1) : compact(r.totalLikes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}
    </>
  );
}
