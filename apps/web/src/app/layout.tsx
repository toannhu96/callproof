import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { Inter } from "next/font/google";
import type { ReactNode } from "react";
import { getDataMode, getOverview } from "@tr/db";
import { ThemeToggle, themeBootScript } from "@/components/theme-toggle";
import { db } from "@/lib/server";
import { compact } from "@/lib/format";
import "./globals.css";

// The typeface CoinMarketCap uses. Self-hosted by Next at build time: no request to Google from the browser.
const inter = Inter({ subsets: ["latin"], display: "swap", variable: "--font-inter" });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"),
  title: { default: "Track Record — who on CMC Community is actually right", template: "%s · Track Record" },
  description: "Paste a CoinMarketCap Community post link and see whether the call was right: graded against CoinMarketCap prices, with hit rates per author and the API call behind every number.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: [{ media: "(prefers-color-scheme: dark)", color: "#0d1421" }, { color: "#ffffff" }] };

export const dynamic = "force-dynamic";

const NAV = [
  { href: "/", label: "Feed" },
  { href: "/leaderboard", label: "Leaderboard" },
  { href: "/methodology", label: "Methodology" },
  { href: "/judge", label: "Verify it" },
];

async function DataBanner() {
  let mode: Awaited<ReturnType<typeof getDataMode>>;
  try {
    mode = await getDataMode(await db());
  } catch {
    return (
      <div role="alert" className="bg-bad-soft px-4 py-2 text-center text-sm font-medium text-bad">
        The database is unreachable. Figures cannot be shown right now.
      </div>
    );
  }
  if (mode !== "demo") return null;
  return (
    <div role="status" className="bg-warn-soft px-4 py-2 text-center text-sm font-medium text-warn">
      Demo data: authors and prices on this page are synthetic and say nothing about real people or markets.
    </div>
  );
}

/** The thin figures strip above the header, as on CoinMarketCap. */
async function StatsStrip() {
  let o: Awaited<ReturnType<typeof getOverview>>;
  try {
    o = await getOverview(await db());
  } catch {
    return null;
  }
  const items = [
    ["Posts checked", o.posts],
    ["Calls", o.calls],
    ["Graded (24h)", o.graded],
    ["Authors", o.authors],
  ] as const;
  return (
    <aside aria-label="At a glance" className="border-b border-border">
      <dl className="num mx-auto flex max-w-6xl gap-x-5 overflow-x-auto px-4 py-2 text-[11px] font-medium whitespace-nowrap text-ink-2">
        {items.map(([label, value]) => (
          <div key={label} className="flex gap-1">
            <dt>{label}:</dt>
            <dd className="font-semibold text-accent">{compact(value)}</dd>
          </div>
        ))}
        <div className="ml-auto hidden gap-1 sm:flex">
          <dt>Prices:</dt>
          <dd className="font-semibold text-accent">CoinMarketCap API</dd>
        </div>
      </dl>
    </aside>
  );
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
      </head>
      <body>
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        <DataBanner />
        <StatsStrip />
        <header className="border-b border-border bg-bg">
          {/* One nav for every width: beside the logo on wide screens, a scrollable second row on narrow ones. */}
          <div className="mx-auto flex min-h-16 max-w-6xl flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2">
            <Link href="/" className="flex items-center gap-2 text-lg font-bold tracking-tight">
              <svg viewBox="0 0 24 24" className="size-7 text-brand" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 18l5-6 4 3 7-9" />
                <path d="M4 21h16" />
              </svg>
              Track Record
            </Link>
            <nav aria-label="Main" className="order-last -mx-2 flex w-[calc(100%+1rem)] items-center gap-1 overflow-x-auto sm:order-none sm:mx-0 sm:mr-auto sm:w-auto">
              {NAV.map((item) => (
                <Link key={item.href} href={item.href} className="rounded-lg px-3 py-2 text-sm font-semibold whitespace-nowrap text-ink hover:text-accent">
                  {item.label}
                </Link>
              ))}
            </nav>
            <span className="ml-auto sm:ml-0">
              <ThemeToggle />
            </span>
          </div>
        </header>
        <main id="main" className="mx-auto max-w-6xl px-4 py-6">
          {children}
        </main>
        <footer className="mt-8 border-t border-border bg-surface-2">
          <div className="mx-auto max-w-6xl space-y-1 px-4 py-6 text-xs text-ink-3">
            <p>
              Data provided by{" "}
              <a href="https://coinmarketcap.com" target="_blank" rel="noopener noreferrer" className="font-semibold text-accent-strong hover:underline">
                CoinMarketCap.com
              </a>
              . Built for the Build with CMC API Hackathon.
            </p>
            <p>Track Record is an independent project. It is not affiliated with or endorsed by CoinMarketCap.</p>
            <p>Not financial advice. A past hit rate does not predict future calls.</p>
          </div>
        </footer>
      </body>
    </html>
  );
}
