import Link from "next/link";
import { PRIMARY_HORIZON } from "@tr/core";
import { getFeed, getOverview, getPopularityVsAccuracy, getVerdictScorecard } from "@tr/db";
import { CallCard } from "@/components/call-card";
import { CheckPost } from "@/components/check-post";
import { Card, EmptyState, PageHeader, Stat, TextLink, VerdictChip } from "@/components/ui";
import { compact, pct, signedPct } from "@/lib/format";
import { db } from "@/lib/server";

const FILTERS = [
  { key: undefined, label: "All calls" },
  { key: "FOLLOW", label: "Follow" },
  { key: "FADE", label: "Fade" },
  { key: "SKIP", label: "Skip" },
] as const;

type VerdictFilter = "FOLLOW" | "SKIP" | "FADE";

export default async function HomePage({ searchParams }: { searchParams: Promise<{ verdict?: string; before?: string }> }) {
  const params = await searchParams;
  const verdict = (["FOLLOW", "SKIP", "FADE"] as const).find((v) => v === params.verdict) as VerdictFilter | undefined;
  const before = Number(params.before) > 0 ? Number(params.before) : undefined;

  const d = await db();
  const [overview, headline, scorecard, feed] = await Promise.all([getOverview(d), getPopularityVsAccuracy(d), getVerdictScorecard(d), getFeed(d, { limit: 20, verdict, before })]);

  return (
    <>
      <PageHeader
        title="Who on CMC Community is actually right?"
        lead="Bullish and Bearish calls from CoinMarketCap Community, graded against CoinMarketCap price history. Likes measure reach. This measures accuracy."
      />

      <section aria-label="Check a call" className="mb-6">
        <CheckPost />
      </section>

      <section aria-label="Headline finding" className="mb-6">
        <Card className="p-5">
          {headline && headline.topByLikes.hitRate !== null && headline.everyoneElse.hitRate !== null ? (
            <>
              <p className="text-sm font-medium tracking-wide text-ink-3 uppercase">Most influential vs most right</p>
              <p className="mt-2 text-lg sm:text-xl">
                The {headline.measure === "influence" ? "highest Influence Score" : "most-liked"} fifth of authors were right <strong className="num">{pct(headline.topByLikes.hitRate)}</strong> of the time. Everyone else: <strong className="num">{pct(headline.everyoneElse.hitRate)}</strong>.
              </p>
              <p className="num mt-2 text-sm text-ink-3">
                {headline.topByLikes.decided.toLocaleString("en-US")} graded calls from {headline.topByLikes.authors} authors, against {headline.everyoneElse.decided.toLocaleString("en-US")} from {headline.everyoneElse.authors}. {PRIMARY_HORIZON} horizon.{" "}
                <TextLink href="/leaderboard">See every author</TextLink>
              </p>
            </>
          ) : (
            <>
              <p className="text-sm font-medium tracking-wide text-ink-3 uppercase">Most influential vs most right</p>
              <p className="mt-2 text-lg">Not enough graded calls yet to compare popular authors with everyone else.</p>
              <p className="num mt-2 text-sm text-ink-3">
                {overview.calls.toLocaleString("en-US")} calls recorded, {overview.graded.toLocaleString("en-US")} graded. A call is graded 24 hours after it is posted, and the comparison needs at least 10 authors with graded calls.
              </p>
            </>
          )}
        </Card>
      </section>

      <section aria-label="Totals" className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Posts recorded" value={compact(overview.posts)} />
        <Stat label="Calls found" value={compact(overview.calls)} sub={overview.pendingClassification > 0 ? `${compact(overview.pendingClassification)} posts waiting to be read` : undefined} />
        <Stat label="Calls graded" value={compact(overview.graded)} sub="24h horizon" />
        <Stat label="Authors" value={compact(overview.authors)} />
      </section>

      {scorecard.length > 0 ? (
        <section aria-labelledby="scorecard-title" className="mb-8">
          <h2 id="scorecard-title" className="text-lg font-semibold">
            Do our verdicts work?
          </h2>
          <p className="mt-1 mb-3 max-w-prose text-sm text-ink-2">Each verdict is issued when a call is posted, using only what was known then. This is how the calls under each verdict turned out.</p>
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[26rem] text-sm">
              <thead className="text-left text-xs tracking-wide text-ink-3 uppercase">
                <tr className="border-b border-border">
                  <th scope="col" className="px-4 py-2 font-medium">
                    Verdict
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    Hit rate
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    Graded calls
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    Average result
                  </th>
                </tr>
              </thead>
              <tbody>
                {(["FOLLOW", "SKIP", "FADE", "NO_RECORD"] as const).flatMap((label) => {
                  const row = scorecard.find((r) => r.label === label);
                  if (!row) return [];
                  const decided = row.hits + row.misses;
                  return [
                    <tr key={label} className="border-b border-border last:border-0">
                      <th scope="row" className="px-4 py-2.5 text-left font-normal">
                        <VerdictChip verdict={label} />
                      </th>
                      <td className="px-4 py-2.5 text-right font-semibold">{decided > 0 ? pct(row.hits / decided) : "–"}</td>
                      <td className="px-4 py-2.5 text-right text-ink-2">{decided.toLocaleString("en-US")}</td>
                      <td className="px-4 py-2.5 text-right text-ink-2">{signedPct(row.meanReturnPct === null ? null : Number(row.meanReturnPct))}</td>
                    </tr>,
                  ];
                })}
              </tbody>
            </table>
          </Card>
        </section>
      ) : null}

      <section aria-labelledby="feed-title">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <h2 id="feed-title" className="mr-auto text-lg font-semibold">
            Latest calls
          </h2>
          <nav aria-label="Filter by verdict" className="flex gap-1 rounded-lg border border-border bg-surface p-1">
            {FILTERS.map((f) => {
              const active = verdict === f.key;
              return (
                <Link
                  key={f.label}
                  href={f.key ? `/?verdict=${f.key}` : "/"}
                  aria-current={active ? "page" : undefined}
                  className={`rounded-md px-2.5 py-1 text-sm font-medium ${active ? "bg-accent-soft text-accent" : "text-ink-2 hover:text-ink"}`}
                >
                  {f.label}
                </Link>
              );
            })}
          </nav>
        </div>

        {feed.length === 0 ? (
          <EmptyState title={verdict ? "No calls with this verdict yet" : "No calls recorded yet"}>
            {verdict ? (
              <p>Follow and Fade verdicts only appear once an author has at least 10 graded calls.</p>
            ) : (
              <p>Paste a CoinMarketCap Community post link above. Each post checked appears here with its grades.</p>
            )}
          </EmptyState>
        ) : (
          <ul className="space-y-3">
            {feed.map((item) => (
              <li key={item.callId}>
                <CallCard item={item} />
              </li>
            ))}
          </ul>
        )}

        {feed.length === 20 ? (
          <div className="mt-4 text-center">
            <Link href={`/?${new URLSearchParams({ ...(verdict ? { verdict } : {}), before: String(feed.at(-1)!.callId) })}`} className="inline-flex rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium hover:bg-surface-2">
              Older calls
            </Link>
          </div>
        ) : null}
      </section>
    </>
  );
}
