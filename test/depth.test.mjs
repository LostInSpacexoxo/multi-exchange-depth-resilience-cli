import test from "node:test";
import assert from "node:assert/strict";
import nock from "nock";
import { intercept, metadata } from "./mock.mjs";
import { venues, fetchBook } from "../dist/index.js";

const raw = { bids: [["99", "2"]], asks: [["101", "3"]] };
const replies = {
  gateio: raw,
  kucoin: { code: "200000", data: raw },
  coinbase: {
    pricebook: {
      bids: [{ price: "99", size: "2" }],
      asks: [{ price: "101", size: "3" }],
    },
  },
  kraken: { error: [], result: { XBTUSDT: raw } },
  htx: { status: "ok", tick: raw },
  binance: raw,
  bybit: { retCode: 0, result: { b: raw.bids, a: raw.asks } },
  okx: { msg: "", code: "0", data: [raw] },
  bitget: { code: "00000", data: raw },
};
for (const venue of venues)
  test(venue + " keyless SDK depth", async (t) => {
    t.after(() => nock.cleanAll());
    const requests = [];
    intercept(
      venue === "hyperliquid" ? "POST" : "GET",
      (body, path, headers) => {
        requests.push({ headers, path });
        if (venue !== "hyperliquid") return replies[venue];
        return (
          metadata[body.type] ?? {
            coin: "@12",
            levels: [[{ px: "99", sz: "2" }], [{ px: "101", sz: "3" }]],
          }
        );
      },
    );
    const book = await fetchBook(venue);
    assert.deepEqual(book.bids, [[99, 2]]);
    assert.deepEqual(book.asks, [[101, 3]]);
    assert.ok(requests.length);
    for (const { headers, path } of requests) {
      assert.doesNotMatch(
        Object.keys(headers).join(","),
        /authorization|api-?key|signature/i,
      );
      assert.doesNotMatch(path, /signature|accesskey/i);
    }
  });
