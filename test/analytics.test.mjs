import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeBook,
  sweep,
  kyleLambda,
  analyze,
  resilience,
  sampleBooks,
  venues,
  marketSymbol,
} from "../dist/index.js";

const book = normalizeBook("binance", "BTC/USDT", {
  bids: [
    [98, 2],
    [99, 1],
  ],
  asks: [
    ["102", "2"],
    [101, 0.5],
    [101, 0.5],
  ],
});
test("consolidation, price priority and quote-sized fills", () => {
  assert.deepEqual(book.asks, [
    [101, 1],
    [102, 2],
  ]);
  const buy = sweep(book, "buy", 203);
  assert.equal(buy.vwap, 101.5);
  assert.equal(buy.slippageUsd, 3);
  assert.equal(buy.slippageBps, 150);
  assert.equal(sweep(book, "sell", 197).slippageUsd, 3);
  const short = sweep(book, "sell", 500);
  assert.equal(short.complete, false);
  assert.equal(short.filledUsd, 295);
  assert.equal(short.slippageBps, null);
  assert.throws(() => sweep(book, "sell", 0));
});
test("OLS has an intercept, excludes missing fills and needs distinct sizes", () => {
  assert.equal(
    kyleLambda([
      { notional: 10000, impactBps: 5 },
      { notional: 20000, impactBps: 8 },
      { notional: 30000, impactBps: null },
    ]),
    3,
  );
  assert.equal(kyleLambda([]), null);
  const a = analyze([book], [50, 500]);
  assert.equal(a.spreadBps, 200);
  assert.equal(a.costs[0].effectiveSpreadBps, 200);
  assert.equal(a.costs[1].effectiveSpreadBps, null);
  assert.equal(a.imbalance, 0);
  assert.equal(a.concentration, 0.5);
  assert.equal(a.lambda, null);
});
test("invalid books and symbols are rejected", () => {
  for (const asks of [
    [],
    [[98, 1]],
    [[100, -2]],
    [[100, "NaN"]],
    [[100, true]],
  ])
    assert.throws(() =>
      normalizeBook("binance", "BTC/USDT", { bids: [[99, 1]], asks }),
    );
  assert.throws(() => marketSymbol("binance", "USDT"));
  assert.equal(marketSymbol("coinbase", "BTC/USDT"), "BTC-USD");
  assert.equal(marketSymbol("hyperliquid", "BTC/USDT"), "UBTC/USDC");
});
test("recovery of lost depth distinguishes stable, depleted and replenished series", () => {
  const snap = (q) =>
    normalizeBook("binance", "BTC/USDT", {
      bids: [[99.99, q]],
      asks: [[100.01, q]],
    });
  const full = snap(1000),
    thin = snap(100);
  assert.equal(resilience([full]).replenishment, null);
  assert.equal(resilience([full, thin, full]).replenishment, 1);
  assert.equal(resilience([full, thin, thin]).replenishment, 0);
  assert.ok(
    resilience([full, thin, full]).score > resilience([full, thin, thin]).score,
  );
});
test("all fixtures sample deterministically", async () => {
  const options = { fixture: true, samples: 3 };
  const runs = await sampleBooks(options);
  assert.equal(runs.length, venues.length);
  assert.deepEqual(runs, await sampleBooks(options));
  for (const run of runs) {
    assert.equal(run.books.length, 3);
    assert.ok(analyze(run.books).lambda > 0);
  }
});
