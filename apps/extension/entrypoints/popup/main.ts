declare const __API_BASE__: string;

const link = document.querySelector<HTMLAnchorElement>("#site");
if (link) link.href = `${__API_BASE__}/leaderboard`;
