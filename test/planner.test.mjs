import { test } from "node:test";
import assert from "node:assert/strict";
import {
  planSlices,
  normalizeBook,
  fixtureBook,
  venues,
} from "../dist/index.js";
const best = normalizeBook("binance", "BTC/USDT", {
  bids: [
    [99, 1],
    [90, 10],
  ],
  asks: [
    [101, 1],
    [110, 10],
  ],
});
const next = normalizeBook("kraken", "BTC/USDT", {
  bids: [
    [98, 1],
    [89, 10],
  ],
  asks: [
    [102, 1],
    [111, 10],
  ],
});
test("routing consumes marginal liquidity without mutating input", () => {
  for (const side of ["buy", "sell"]) {
    const p = planSlices([best, next], { side, notional: 190, slices: 2 });
    assert.deepEqual(
      p.orders.map((o) => o.venue),
      ["binance", "kraken"],
    );
    assert.ok(p.savingsUsd > 0);
    assert.equal(p.singleVenue.venue, "binance");
    assert.equal(best.asks[0][1], 1);
  }
});
test("previews use non-exponential GTC limits with bounded quantity", () => {
  for (const venue of venues) {
    const [o] = planSlices([fixtureBook(venue)], {
      notional: 100,
      slices: 1,
      offsetBps: 5,
    }).orders;
    assert.ok(+o.price > 100005);
    assert.ok(+o.price * +o.size <= 100);
    assert.doesNotMatch(o.size, /e/);
    assert.ok(o.preview.method);
    assert.ok(JSON.stringify(o.preview.payload).includes(o.size));
  }
});
test("reject invalid plans and missing liquidity", () => {
  for (const options of [
    { slices: 1.5 },
    { notional: -1 },
    { notional: 1e6 },
    { offsetBps: Infinity },
    { side: "bid" },
  ])
    assert.throws(() => planSlices([best], options));
  assert.throws(() => planSlices([best, best]));
  assert.throws(() => planSlices([]));
});
