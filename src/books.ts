import { setTimeout as wait } from "node:timers/promises";
import { RestClient as Gate } from "gateio-api";
import { SpotClient as Kucoin } from "kucoin-api";
import { CBAdvancedTradeClient as Coinbase } from "coinbase-api";
import { SpotClient as Htx } from "@siebly/htx-api";
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api";
import { SpotClient as Kraken } from "@siebly/kraken-api";
import { MainClient as Binance } from "binance";
import { RestClientV5 as Bybit } from "bybit-api";
import { RestClient as Okx } from "okx-api";
import { RestClientV2 as Bitget } from "bitget-api";

export const venues = Object.freeze([
  "gateio",
  "kucoin",
  "coinbase",
  "hyperliquid",
  "kraken",
  "htx",
  "binance",
  "bybit",
  "okx",
  "bitget",
] as const);
export type Venue = (typeof venues)[number];
export type Level = readonly [price: number, quantity: number];
export interface Book {
  venue: Venue;
  symbol: string;
  market: string;
  bids: Level[];
  asks: Level[];
  fixture: boolean;
  timestamp: number;
}
export class InputError extends Error {}
export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new InputError(message);
}
export function positive(n: number) {
  check(Number.isFinite(n) && n > 0, "Expected a positive finite number");
  return n;
}
export function marketSymbol(venue: Venue, symbol: string) {
  check(venues.includes(venue), "Unknown venue");
  check(
    /^[A-Z0-9]{1,15}\/(USDT|USDC|USD)$/.test(symbol),
    "Expected BASE/USDT, BASE/USDC or BASE/USD",
  );
  const [base, quote] = symbol.split("/");
  check(base !== quote, "Base and quote must differ");
  switch (venue) {
    case "coinbase":
      return base + "-USD";
    case "hyperliquid":
      return (
        (base === "BTC" ? "UBTC" : base === "ETH" ? "UETH" : base) + "/USDC"
      );
    case "kraken":
      return (base === "BTC" ? "XBT" : base) + quote;
    case "gateio":
      return base + "_" + quote;
    case "kucoin":
    case "okx":
      return base + "-" + quote;
    case "htx":
      return (base + quote).toLowerCase();
    default:
      return base + quote;
  }
}
interface RawBook {
  bids: readonly (readonly unknown[])[];
  asks: readonly (readonly unknown[])[];
}
function decimal(value: unknown) {
  check(
    typeof value === "number" ||
      (typeof value === "string" && /^\d+(\.\d+)?$/.test(value)),
    "Invalid book level",
  );
  return positive(Number(value));
}
export function normalizeBook(
  venue: Venue,
  symbol: string,
  raw: RawBook,
  fixture = false,
): Book {
  function levels(rows: RawBook["bids"], direction: number): Level[] {
    const sizes = new Map<number, number>();
    for (const row of rows) {
      check(Array.isArray(row), "Invalid book level");
      const price = decimal(row[0]);
      sizes.set(price, positive((sizes.get(price) ?? 0) + decimal(row[1])));
    }
    return [...sizes].sort(([a], [b]) => direction * (a - b));
  }
  const bids = levels(raw.bids, -1),
    asks = levels(raw.asks, 1);
  check(
    bids.length && asks.length && bids[0][0] < asks[0][0],
    "Empty, locked or crossed book",
  );
  return {
    venue,
    symbol,
    market: marketSymbol(venue, symbol),
    bids,
    asks,
    fixture,
    timestamp: fixture ? 0 : Date.now(),
  };
}
export const network = { timeout: 10000, maxRedirects: 0 };
async function depth(venue: Venue, symbol: string): Promise<RawBook> {
  switch (venue) {
    case "gateio":
      return new Gate({}, network).getSpotOrderBook({
        currency_pair: symbol,
        limit: 100,
      });
    case "kucoin":
      return (await new Kucoin({}, network).getOrderBookLevel100({ symbol }))
        .data;
    case "coinbase": {
      const b = (
        await new Coinbase({}, network).getPublicProductBook({
          product_id: symbol,
          limit: 100,
        })
      ).pricebook;
      const convert = ({ price, size }: { price: string; size: string }) => [
        price,
        size,
      ];
      return { bids: b.bids.map(convert), asks: b.asks.map(convert) };
    }
    case "hyperliquid": {
      const { levels } = await new Hyperliquid({}, network).getOrderBook({
        coin: symbol,
      });
      const convert = ({ px, sz }: { px: string; sz: string }) => [px, sz];
      return { bids: levels[0].map(convert), asks: levels[1].map(convert) };
    }
    case "kraken":
      return Object.values(
        (
          await new Kraken({}, network).getOrderBook({
            pair: symbol,
            count: 100,
          })
        ).result,
      )[0];
    case "htx":
      return (
        await new Htx({}, network).getMarketDepth({ symbol, type: "step0" })
      ).tick;
    case "binance":
      return new Binance({ disableTimeSync: true }, network).getOrderBook({
        symbol,
        limit: 100,
      });
    case "bybit": {
      const { result } = await new Bybit({}, network).getOrderbook({
        category: "spot",
        symbol,
        limit: 100,
      });
      return { bids: result.b, asks: result.a };
    }
    case "okx":
      return (
        await new Okx({}, network).getOrderBook({ instId: symbol, sz: "100" })
      )[0];
    case "bitget":
      return (
        await new Bitget({}, network).getSpotOrderBookDepth({
          symbol,
          limit: "100",
        })
      ).data;
  }
}
export async function fetchBook(venue: Venue, symbol = "BTC/USDT") {
  const market = marketSymbol(venue, symbol);
  try {
    return normalizeBook(venue, symbol, await depth(venue, market));
  } catch {
    throw new InputError(venue + " depth unavailable for " + market);
  }
}
export function fixtureBook(venue: Venue, symbol = "BTC/USDT", sample = 0) {
  const i = venues.indexOf(venue);
  const mid = symbol.startsWith("BTC/")
    ? 100000
    : symbol.startsWith("ETH/")
      ? 3000
      : 100;
  const factor = [1, 0.55, 0.75 + i / 40][sample % 3];
  const side = (sign: number) =>
    Array.from({ length: 20 }, (_, j) => [
      mid * (1 + (sign * (0.5 + i * 0.1 + j * (1 + (i % 3)) * 0.4)) / 10000),
      ((12000 + i * 2300 + j * 300) * (sign === 1 ? 1 : 0.93) * factor) / mid,
    ]);
  return normalizeBook(venue, symbol, { bids: side(-1), asks: side(1) }, true);
}
export interface SamplingOptions {
  symbol?: string;
  venues?: readonly Venue[];
  fixture?: boolean;
  samples?: number;
  intervalMs?: number;
}
export async function sampleBooks({
  symbol = "BTC/USDT",
  venues: selected = venues,
  fixture = false,
  samples = 1,
  intervalMs = 1000,
}: SamplingOptions = {}) {
  check(
    selected.length && new Set(selected).size === selected.length,
    "Select distinct venues",
  );
  check(
    Number.isInteger(samples) && samples >= 1 && samples <= 60,
    "Samples must be 1–60",
  );
  check(
    Number.isInteger(intervalMs) && intervalMs >= 100 && intervalMs <= 60000,
    "Interval must be 100–60000 ms",
  );
  return Promise.all(
    selected.map(async (venue) => {
      const market = marketSymbol(venue, symbol),
        books: Book[] = [];
      try {
        for (let i = 0; i < samples; i++) {
          if (i && !fixture) await wait(intervalMs);
          books.push(
            fixture
              ? fixtureBook(venue, symbol, i)
              : await fetchBook(venue, symbol),
          );
        }
        return { venue, market, books };
      } catch {
        return { venue, market, books: [], error: "Depth unavailable" };
      }
    }),
  );
}
