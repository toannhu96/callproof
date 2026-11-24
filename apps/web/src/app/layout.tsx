import type { Metadata, Viewport } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { getDataMode } from "@tr/db";
import { ThemeToggle, themeBootScript } from "@/components/theme-toggle";
import { db } from "@/lib/server";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"),
  title: { default: "Track Record — who on CMC Community is actually right", template: "%s · Track Record" },
  description: "Every call on CoinMarketCap Community, graded against CoinMarketCap prices. Hit rates per author, with the API call behind every number.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: [{ media: "(prefers-color-scheme: dark)", color: "#121211" }, { color: "#f6f5f2" }] };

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

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
      </head>
      <body>
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        <DataBanner />
        <header className="border-b border-border bg-surface">
          <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3">
            <Link href="/" className="mr-auto flex items-center gap-2 font-semibold tracking-tight">
              <svg viewBox="0 0 24 24" className="size-6 text-accent" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 18l5-6 4 3 7-9" />
                <path d="M4 21h16" />
              </svg>
              Track Record
            </Link>
            <nav aria-label="Main" className="hidden items-center gap-1 sm:flex">
              {NAV.map((item) => (
                <Link key={item.href} href={item.href} className="rounded-lg px-3 py-1.5 text-sm font-medium text-ink-2 hover:bg-surface-2 hover:text-ink">
                  {item.label}
                </Link>
              ))}
            </nav>
            <ThemeToggle />
          </div>
          <nav aria-label="Main" className="flex gap-1 overflow-x-auto border-t border-border px-2 py-1.5 sm:hidden">
            {NAV.map((item) => (
              <Link key={item.href} href={item.href} className="rounded-lg px-3 py-1.5 text-sm font-medium whitespace-nowrap text-ink-2">
                {item.label}
              </Link>
            ))}
          </nav>
        </header>
        <main id="main" className="mx-auto max-w-5xl px-4 py-8">
          {children}
        </main>
        <footer className="border-t border-border">
          <div className="mx-auto max-w-5xl space-y-1 px-4 py-6 text-sm text-ink-3">
            <p>
              Data provided by{" "}
              <a href="https://coinmarketcap.com" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                CoinMarketCap.com
              </a>
              . Built for the Build with CMC API Hackathon.
            </p>
            <p>Not financial advice. A past hit rate does not predict future calls.</p>
          </div>
        </footer>
      </body>
    </html>
  );
}
