import "server-only";
import { classifyPost, createCmcClient, type ApiReceipt } from "@tr/core";

/** CMC client factory bound to this deployment's key and optional test host. */
export function cmcFactory() {
  const apiKey = process.env.CMC_PRO_API_KEY;
  if (!apiKey) return null;
  return (onReceipt: (r: ApiReceipt) => Promise<void>) => createCmcClient({ apiKey, onReceipt, baseUrl: process.env.CMC_API_BASE || undefined });
}

/** Decisions API classifier, or undefined when no OpenAI key is configured. */
export function classifier() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return undefined;
  return (post: Parameters<typeof classifyPost>[0]) => classifyPost(post, { apiKey, baseUrl: process.env.OPENAI_API_BASE || undefined });
}
