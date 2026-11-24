import Link from "next/link";

export default function NotFound() {
  return (
    <div className="py-16 text-center">
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <p className="mt-2 text-ink-2">That author or call is not in the record.</p>
      <Link href="/" className="mt-6 inline-flex rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium hover:bg-surface-2">
        Back to the feed
      </Link>
    </div>
  );
}
