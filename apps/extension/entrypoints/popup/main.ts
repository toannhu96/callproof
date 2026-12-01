import { browser } from "#imports";

declare const __API_BASE__: string;

const link = document.querySelector<HTMLAnchorElement>("#site");
if (link) link.href = `${__API_BASE__}/leaderboard`;

const share = document.querySelector<HTMLInputElement>("#share");
if (share) {
  void browser.storage.local.get("share").then((v) => {
    share.checked = v.share !== false;
  });
  share.addEventListener("change", () => void browser.storage.local.set({ share: share.checked }));
}
