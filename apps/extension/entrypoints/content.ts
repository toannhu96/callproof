import { browser, defineContentScript } from "#imports";
import { annotate } from "../lib/annotate";

declare const __API_BASE__: string;

export default defineContentScript({
  // Only the Community section; the extension does nothing anywhere else.
  matches: ["https://coinmarketcap.com/community/*"],
  runAt: "document_idle",
  main(ctx) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;

    const run = async () => {
      if (running || !ctx.isValid) return;
      running = true;
      try {
        // Sharing is on unless the viewer turned it off in the popup.
        const stored = await browser.storage.local.get("share").catch(() => ({}) as Record<string, unknown>);
        await annotate(__API_BASE__, document, fetch, { share: stored.share !== false });
      } finally {
        running = false;
      }
    };

    // The feed loads more posts on scroll; batch DOM changes into one request.
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(run, 600);
    };

    const observer = new MutationObserver((mutations) => {
      if (mutations.some((m) => m.addedNodes.length > 0)) schedule();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    ctx.onInvalidated(() => {
      observer.disconnect();
      clearTimeout(timer);
    });

    schedule();
  },
});
