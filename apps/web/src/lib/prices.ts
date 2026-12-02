import "server-only";
import { currentPrices, type CurrentPrice } from "@tr/db";
import { cmcFactory } from "./cmc";
import { db } from "./server";

/**
 * "Price now" for the coins on a page. Cached in the database for five minutes
 * per coin, so page views do not spend credits. A failure shows no price rather
 * than breaking the page.
 */
export async function pricesNow(coinIds: number[]): Promise<Map<number, CurrentPrice>> {
  try {
    return await currentPrices(await db(), cmcFactory(), coinIds);
  } catch {
    return new Map();
  }
}
