import { Decimal } from "decimal.js";
import { sweep, midpoint, type Side } from "./analytics.js";
import { type Book, check, positive } from "./books.js";
import { limitOrder, type Limit, type Preview } from "./orders.js";

export interface PlanOptions {
  side?: Side;
  notional?: number;
  slices?: number;
  offsetBps?: number;
}
export interface Slice extends Limit {
  notional: number;
  estimatedSlippageUsd: number;
  preview: Preview;
}
export function settings({
  side = "buy",
  notional = 100,
  slices = 4,
  offsetBps = 0,
}: PlanOptions) {
  check(side === "buy" || side === "sell", "Side must be buy or sell");
  check(
    Number.isInteger(slices) && slices >= 1 && slices <= 100,
    "Slices must be 1–100",
  );
  check(
    Number.isFinite(offsetBps) && Math.abs(offsetBps) <= 100,
    "Offset must be within 100 bps",
  );
  return { side, notional: positive(notional), slices, offsetBps };
}
function limit(
  book: Book,
  side: Side,
  amount: number,
  lastPrice: number,
  offset: number,
): Limit {
  const direction = side === "buy" ? 1 : -1;
  const raw = new Decimal(lastPrice).mul(1 + (direction * offset) / 10000);
  // Round the limit outward to reach the intended level. Use conservative
  // precision for spot BTC and Hyperliquid's five significant figures.
  const price = raw.toSignificantDigits(
    book.venue === "hyperliquid" ? 5 : 7,
    side === "buy" ? Decimal.ROUND_UP : Decimal.ROUND_DOWN,
  );
  const size = new Decimal(amount)
    .div(Decimal.max(price, midpoint(book)))
    .toDecimalPlaces(
      book.symbol.startsWith("BTC/") ? 5 : 8,
      Decimal.ROUND_DOWN,
    );
  check(size.isPositive() && !size.isZero(), "Slice below quantity precision");
  return {
    venue: book.venue,
    market: book.market,
    side,
    price: price.toFixed(),
    size: size.toFixed(),
  };
}
export function planSlices(books: readonly Book[], options: PlanOptions = {}) {
  const params = settings(options);
  const { side, notional, slices, offsetBps } = params;
  check(
    books.length &&
      books.every(
        (b) => b.symbol === books[0].symbol && b.fixture === books[0].fixture,
      ) &&
      new Set(books.map((b) => b.venue)).size === books.length,
    "Expected distinct venues for the same symbol and source",
  );
  const candidates = books.map((book) => ({ book, allocated: 0, cost: 0 }));
  const singleVenue =
    books
      .flatMap((book) => {
        const { slippageUsd } = sweep(book, side, notional);
        return slippageUsd === null ? [] : [{ venue: book.venue, slippageUsd }];
      })
      .sort((a, b) => a.slippageUsd - b.slippageUsd)
      .at(0) ?? null;
  const orders: Slice[] = [];
  const amount = notional / slices;
  let estimatedSlippageUsd = 0;
  for (let i = 0; i < slices; i++) {
    // Difference of cumulative costs is the incremental cost of the next slice.
    const ranked = candidates
      .flatMap((candidate) => {
        const result = sweep(
          candidate.book,
          side,
          (candidate.allocated + 1) * amount,
        );
        if (result.slippageUsd === null) return [];
        return [
          {
            candidate,
            last: result.lastPrice,
            total: result.slippageUsd,
            cost: result.slippageUsd - candidate.cost,
          },
        ];
      })
      .sort((a, b) => a.cost - b.cost);
    check(ranked.length, "Insufficient depth for a complete slice");
    const { candidate, last, total, cost } = ranked[0];
    candidate.allocated++;
    candidate.cost = total;
    estimatedSlippageUsd += cost;
    const order = limit(candidate.book, side, amount, last, offsetBps);
    orders.push({
      ...order,
      notional: amount,
      estimatedSlippageUsd: cost,
      preview: limitOrder(order).preview,
    });
  }
  return {
    ...params,
    symbol: books[0].symbol,
    fixture: books[0].fixture,
    orders,
    estimatedSlippageUsd,
    singleVenue,
    savingsUsd: singleVenue
      ? singleVenue.slippageUsd - estimatedSlippageUsd
      : null,
  };
}
