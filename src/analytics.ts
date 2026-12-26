import { type Book, type Level, check, positive } from "./books.js";
export type Side = "buy" | "sell";
export const defaultNotionals = Object.freeze([10000, 50000, 100000, 250000]);
export const midpoint = (b: Book) => (b.bids[0][0] + b.asks[0][0]) / 2;
const spread = (b: Book) =>
  ((b.asks[0][0] - b.bids[0][0]) * 10000) / midpoint(b);
export function sweep(book: Book, side: Side, notional: number) {
  check(side === "buy" || side === "sell", "Unknown side");
  const levels = side === "buy" ? book.asks : book.bids;
  let remaining = positive(notional),
    quantity = 0,
    lastPrice = 0;
  for (const [price, size] of levels) {
    const used = Math.min(remaining, price * size);
    quantity += used / price;
    remaining -= used;
    lastPrice = price;
    if (remaining <= notional * 1e-12) break;
  }
  const complete = remaining <= notional * 1e-12;
  const filledUsd = notional - remaining;
  const vwap = filledUsd / positive(quantity);
  const slippageUsd =
    (side === "buy" ? 1 : -1) * (filledUsd - midpoint(book) * quantity);
  return {
    notional,
    complete,
    filledUsd,
    quantity,
    lastPrice,
    vwap,
    slippageUsd: complete ? slippageUsd : null,
    slippageBps: complete
      ? (slippageUsd * 10000) / (midpoint(book) * quantity)
      : null,
  };
}

export function kyleLambda(
  points: readonly { notional: number; impactBps: number | null }[],
) {
  let count = 0,
    xMean = 0,
    yMean = 0,
    covariance = 0,
    variance = 0;
  for (const { notional, impactBps } of points) {
    if (impactBps === null) continue;
    check(Number.isFinite(impactBps), "Invalid impact");
    const x = positive(notional) / 10000,
      dx = x - xMean;
    count++;
    xMean += dx / count;
    yMean += (impactBps - yMean) / count;
    variance += dx * (x - xMean);
    covariance += dx * (impactBps - yMean);
  }
  return variance > 0 ? covariance / variance : null;
}
function snapshot(book: Book) {
  const total = (levels: Level[]) =>
    levels.reduce((sum, [, size]) => sum + size, 0);
  const bids = total(book.bids),
    asks = total(book.asks);
  const top = book.bids[0][1] + book.asks[0][1];
  const near = (levels: Level[]) =>
    levels.reduce(
      (sum, [price, size]) =>
        Math.abs(price / midpoint(book) - 1) <= 0.001
          ? sum + price * size
          : sum,
      0,
    );
  return {
    imbalance: (bids - asks) / (bids + asks),
    concentration: bids + asks > top ? top / (bids + asks - top) : null,
    depthUsd: Math.min(near(book.bids), near(book.asks)),
  };
}
export function resilience(books: readonly Book[]) {
  check(
    books.length &&
      books.every(
        (b) => b.venue === books[0].venue && b.symbol === books[0].symbol,
      ),
    "Expected snapshots of one market",
  );
  const states = books.map(snapshot),
    last = states[states.length - 1];
  const baseline = states[0].depthUsd;
  const trough = Math.min(...states.map((s) => s.depthUsd));
  const replenishment =
    baseline > trough
      ? Math.min(1, (last.depthUsd - trough) / (baseline - trough))
      : null;
  const quality =
    (1 / (1 + spread(books[books.length - 1]) / 5) +
      Math.min(1, last.depthUsd / 100000) +
      1 -
      Math.abs(last.imbalance)) /
    3;
  const score =
    100 *
    (replenishment === null ? quality : 0.75 * quality + 0.25 * replenishment);
  return { ...last, replenishment, score, samples: books.length };
}
export function analyze(
  books: readonly Book[],
  notionals: readonly number[] = defaultNotionals,
) {
  const stats = resilience(books),
    book = books[books.length - 1];
  check(
    notionals.length && new Set(notionals).size === notionals.length,
    "Expected distinct notionals",
  );
  const costs = notionals.map((notional) => {
    const buy = sweep(book, "buy", notional),
      sell = sweep(book, "sell", notional);
    const effectiveSpreadBps =
      buy.complete && sell.complete
        ? ((buy.vwap - sell.vwap) * 10000) / midpoint(book)
        : null;
    return { notional, buy, sell, effectiveSpreadBps };
  });
  const lambda = kyleLambda(
    costs.map(({ notional, effectiveSpreadBps }) => ({
      notional,
      impactBps: effectiveSpreadBps === null ? null : effectiveSpreadBps / 2,
    })),
  );
  return {
    venue: book.venue,
    market: book.market,
    fixture: book.fixture,
    mid: midpoint(book),
    spreadBps: spread(book),
    ...stats,
    lambda,
    costs,
  };
}
