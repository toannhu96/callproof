import type { Metadata } from "next";
import { getDataMode, getLatestGradedCallId, getLeaderboard, getOverview, getRecentReceipts } from "@tr/db";
import { receiptToCurl } from "@tr/core";
import { Card, PageHeader, TextLink } from "@/components/ui";
import { timeAgo, utc } from "@/lib/format";
import { db } from "@/lib/server";

export const metadata: Metadata = { title: "Verify it in 60 seconds", description: "A no-login walkthrough for checking this site's claims against CoinMarketCap yourself." };

export default async function JudgePage() {
  const d = await db();
  const [mode, overview, gradedCallId, board, receipts] = await Promise.all([getDataMode(d), getOverview(d), getLatestGradedCallId(d), getLeaderboard(d), getRecentReceipts(d, 5)]);
  const topAuthor = board.find((r) => r.ranked);
  const lastRun = overview.lastRecordRun;

  const steps = [
    {
      title: "Check that the recorder is live",
      body: lastRun ? (
        <>
          Last recorder pass started <strong className="text-ink">{timeAgo(lastRun.startedAt)}</strong> ({utc(lastRun.startedAt)}). It runs once a day; checking a post link prices and grades that post straight away.{" "}
          {lastRun.error ? <span className="text-bad">That pass ended with an error: {lastRun.error}</span> : null}
        </>
      ) : (
        <>No recorder pass has run against this database yet. Posts checked by link are priced and graded without it.</>
      ),
    },
    {
      title: "Open one graded call and re-run its API calls",
      body: gradedCallId !== null ? (
        <>
          <TextLink href={`/call/${gradedCallId}`}>Call #{gradedCallId}</TextLink> shows the post, the price at post time, the outcome, and a curl command for each CoinMarketCap request behind it.
        </>
      ) : (
        <>No call has been graded yet. Paste a CoinMarketCap post link on the home page: a post more than an hour old is graded at once.</>
      ),
    },
    {
      title: "Check an author's arithmetic",
      body: topAuthor ? (
        <>
          <TextLink href={`/author/${topAuthor.authorId}`}>{topAuthor.nickname}</TextLink> is the top-ranked author: {topAuthor.hits} hits in {topAuthor.hits + topAuthor.misses} decided calls. The ledger on that page lists every call, so the count can be checked by hand.
        </>
      ) : (
        <>No author has 10 graded calls yet, so nobody is ranked.</>
      ),
    },
    {
      title: "Read the rules",
      body: (
        <>
          <TextLink href="/methodology">Methodology</TextLink> lists every threshold. The verdict is produced by fixed rules, and the model only classifies post text.
        </>
      ),
    },
    {
      title: "Query the public API",
      body: (
        <>
          No key or login is needed:
          <pre className="mt-2 overflow-x-auto rounded-lg bg-surface-2 p-3 font-mono text-xs" tabIndex={0}>
            {`curl -s "${process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"}/api/v1/health"`}
          </pre>
        </>
      ),
    },
  ];

  return (
    <>
      <PageHeader title="Verify it in 60 seconds" lead="No login, no key. Each step below points at something you can check against CoinMarketCap yourself." />

      {mode === "demo" ? (
        <p className="mb-6 rounded-lg bg-warn-soft px-4 py-3 text-sm text-warn">This database holds synthetic demo data, so the receipts below are placeholders and cannot be reproduced against CoinMarketCap.</p>
      ) : null}

      <ol className="space-y-3">
        {steps.map((step, i) => (
          <li key={step.title}>
            <Card className="flex gap-4 p-4">
              <span className="num flex size-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-bold text-accent-strong" aria-hidden="true">
                {i + 1}
              </span>
              <div className="min-w-0">
                <h2 className="font-bold">{step.title}</h2>
                <div className="mt-1 text-sm text-ink-2">{step.body}</div>
              </div>
            </Card>
          </li>
        ))}
      </ol>

      <h2 className="mt-8 mb-3 text-lg font-bold">Most recent CoinMarketCap calls</h2>
      {receipts.length === 0 ? (
        <Card className="p-4 text-sm text-ink-3">No API calls have been logged yet.</Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="cmc-table min-w-[40rem]">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Request</th>
                <th scope="col" className="r">
                  HTTP
                </th>
                <th scope="col" className="r">
                  Credits
                </th>
              </tr>
            </thead>
            <tbody>
              {receipts.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="whitespace-nowrap text-ink-2">{utc(r.fetchedAt)}</td>
                  <td>
                    <code className="font-mono text-xs break-all">{receiptToCurl(r)}</code>
                  </td>
                  <td className="r">{r.httpStatus}</td>
                  <td className="r">{r.creditCount ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
