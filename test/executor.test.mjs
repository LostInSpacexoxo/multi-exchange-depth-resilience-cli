import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import nock from "nock";
import { intercept } from "./mock.mjs";
import { execute, cancel, caps } from "../dist/index.js";

const options = { live: true, venues: ["binance"], slices: 1, notional: 250 };
const journal = () =>
  join(process.env.HOME, ".multi-exchange-depth-resilience", "journal.json");
const random = () => randomBytes(32).toString("hex");
function setup(t) {
  process.env.HOME = mkdtempSync(join(tmpdir(), "depth-"));
  process.env.BINANCE_API_KEY = random();
  process.env.BINANCE_API_SECRET = random();
  t.after(() => {
    nock.cleanAll();
    rmSync(process.env.HOME, { recursive: true, force: true });
  });
  intercept("GET", () => ({ bids: [[99, 1000]], asks: [[101, 1000]] }));
  const requests = { submitted: 0, cancelled: 0 };
  intercept("POST", () => ({ orderId: ++requests.submitted, status: "NEW" }));
  intercept("DELETE", () => ({
    orderId: ++requests.cancelled,
    status: "CANCELED",
  }));
  return requests;
}
test("dry by default, hard live gate and preflight caps", async (t) => {
  const req = setup(t);
  assert.equal((await execute({ venues: ["binance"] })).live, false);
  assert.equal((await execute({ ...options, live: "true" })).live, false);
  assert.equal(existsSync(journal()), false);
  await assert.rejects(execute({ ...options, fixture: true }), /fixture/i);
  await assert.rejects(execute({ ...options, notional: 251 }), /order cap/i);
  await assert.rejects(
    execute({ ...options, slices: 5, notional: 1001 }),
    /session cap/i,
  );
  delete process.env.BINANCE_API_KEY;
  await assert.rejects(execute(options), /BINANCE_API_KEY/);
  assert.equal(req.submitted, 0);
});
test("cancel requires a local ID, matching account and open status", async (t) => {
  const req = setup(t);
  const {
    receipts: [{ localId }],
  } = await execute(options);
  assert.equal((await cancel(localId)).live, false);
  await assert.rejects(cancel("1", { live: true }), /owned/);
  const key = process.env.BINANCE_API_KEY;
  process.env.BINANCE_API_KEY = random();
  await assert.rejects(cancel(localId, { live: true }), /account/);
  assert.equal(req.cancelled, 0);
  process.env.BINANCE_API_KEY = key;
  assert.equal((await cancel(localId, { live: true })).live, true);
  await assert.rejects(cancel(localId, { live: true }), /owned/);
  assert.equal(req.cancelled, 1);
  const data = readFileSync(journal(), "utf8");
  for (const secret of [key, process.env.BINANCE_API_SECRET])
    assert.ok(!data.includes(secret));
});
test("open limit counts previous runs and daily spend survives cancellation", async (t) => {
  const req = setup(t);
  const ids = [];
  for (let i = 0; i < caps.open; i++)
    ids.push((await execute(options)).receipts[0].localId);
  await assert.rejects(execute(options), /open/i);
  await cancel(ids[0], { live: true });
  await assert.rejects(execute(options), /daily/i);
  assert.equal(req.submitted, caps.open);
});
test("ambiguous submissions retain reservations and corrupted journals block live trading", async (t) => {
  setup(t);
  nock.cleanAll();
  intercept("GET", () => ({ bids: [[99, 100]], asks: [[101, 100]] }));
  intercept("POST", () => ({ code: -1, msg: process.env.BINANCE_API_SECRET }));
  await assert.rejects(
    execute(options),
    (error) =>
      error.message.includes("uncertain") &&
      !error.message.includes(process.env.BINANCE_API_SECRET),
  );
  const [entry] = JSON.parse(readFileSync(journal(), "utf8"));
  assert.equal(entry.state, "pending");
  await assert.rejects(cancel(entry.localId, { live: true }), /owned/);
  writeFileSync(journal(), "{}");
  await assert.rejects(execute(options), /journal/i);
});
test("overlapping executions cannot race the ledger", async (t) => {
  const req = setup(t);
  const results = await Promise.allSettled([
    execute(options),
    execute(options),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(req.submitted, 1);
});
test("asynchronous cancellation acknowledgements still consume open slots", async (t) => {
  setup(t);
  nock.cleanAll();
  process.env.BYBIT_API_KEY = random();
  process.env.BYBIT_API_SECRET = random();
  intercept("GET", () => ({
    retCode: 0,
    result: { b: [[99, 1000]], a: [[101, 1000]] },
  }));
  intercept("POST", () => ({ retCode: 0, result: { orderId: "1234" } }));
  const opts = { ...options, venues: ["bybit"] };
  const { receipts } = await execute(opts);
  const result = await cancel(receipts[0].localId, { live: true });
  assert.equal(result.state, "cancelRequested");
  await assert.rejects(execute({ ...opts, slices: caps.open }), /open/i);
});
test("a later failure records earlier submissions and stops the batch", async (t) => {
  setup(t);
  nock.cleanAll();
  intercept("GET", () => ({ bids: [[99, 1000]], asks: [[101, 1000]] }));
  let count = 0;
  intercept("POST", () =>
    ++count === 1 ? { orderId: 1, status: "NEW" } : { code: -1 },
  );
  await assert.rejects(execute({ ...options, slices: 3 }), /uncertain/);
  assert.equal(count, 2);
  const entries = JSON.parse(readFileSync(journal(), "utf8"));
  assert.deepEqual(
    entries.map((e) => e.state),
    ["open", "pending"],
  );
  assert.equal(entries[0].orderId, "1");
});
test("unavailable depth is reported on preview and blocks live routing", async (t) => {
  const req = setup(t);
  const venues = ["binance", "bybit"];
  const result = await execute({ venues });
  assert.deepEqual(result.unavailable, ["bybit"]);
  await assert.rejects(execute({ ...options, venues }), /depth/);
  assert.equal(req.submitted, 0);
});
