import { defineConfig } from "wxt";

// The site that serves /api/v1/badges. Override at build time: WXT_API_BASE=https://your-site pnpm build
const apiBase = process.env.WXT_API_BASE ?? "http://localhost:3000";

export default defineConfig({
  manifest: {
    name: "Track Record for CMC Community",
    description: "Shows each CoinMarketCap Community author's graded hit rate next to their posts.",
    // Least privilege: storage holds only the sharing on/off choice; no tabs, no host permissions beyond the content script match.
    permissions: ["storage"],
    homepage_url: apiBase,
  },
  vite: () => ({ define: { __API_BASE__: JSON.stringify(apiBase) } }),
});
