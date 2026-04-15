import { config } from "../config.js";
import { logger } from "../logger.js";

interface FrankfurterRangeResponse {
  amount: number;
  base: string;
  start_date: string;
  end_date: string;
  rates: Record<string, Record<string, number>>;
}

const cache = new Map<string, { value: FrankfurterRangeResponse; expiresAt: number }>();
const TTL_MS = 60_000;

export async function fetchRates(params: {
  from: string;
  to: string;
  base: string;
  symbols: string[];
  signal?: AbortSignal;
}): Promise<FrankfurterRangeResponse> {
  const key = `${params.from}|${params.to}|${params.base}|${params.symbols.slice().sort().join(",")}`;
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;

  const url = new URL(`${params.from}..${params.to}`, config.frankfurterUrl);
  url.searchParams.set("base", params.base);
  url.searchParams.set("symbols", params.symbols.join(","));

  logger.debug({ url: url.toString() }, "frankfurter fetch");
  const init: RequestInit = {};
  if (params.signal) init.signal = params.signal;
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`Frankfurter ${res.status}: ${await res.text()}`);
  const value = (await res.json()) as FrankfurterRangeResponse;
  cache.set(key, { value, expiresAt: Date.now() + TTL_MS });
  return value;
}
