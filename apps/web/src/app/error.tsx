"use client";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert" className="py-16 text-center">
      <h1 className="text-2xl font-semibold">Something went wrong loading this page</h1>
      <p className="mt-2 text-ink-2">No figures are shown rather than risk showing wrong ones.</p>
      <button type="button" onClick={reset} className="mt-6 inline-flex rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium hover:bg-surface-2">
        Try again
      </button>
    </div>
  );
}
