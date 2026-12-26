import { test } from "node:test";
import assert from "node:assert/strict";
import nock from "nock";
import { randomBytes } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { intercept, metadata } from "./mock.mjs";
import { limitOrder, cancelOrder, credentials } from "../dist/orders.js";
import { planSlices, fixtureBook, venues } from "../dist/index.js";

const id = "12345";
const responses = {
  gateio: { id, status: "cancelled" },
  kucoin: { code: "200000", data: { orderId: id } },
  coinbase: {
    success: true,
    success_response: { order_id: id },
    results: [{ success: true, order_id: id }],
  },
  kraken: { error: [], result: { txid: [id], count: 1 } },
  htx: { status: "ok", data: id },
  binance: { orderId: Number(id), status: "CANCELED" },
  bybit: { retCode: 0, result: { orderId: id } },
  okx: { msg: "", code: "0", data: [{ ordId: id, sCode: "0" }] },
  bitget: { code: "00000", data: { orderId: id } },
};
const signature = {
  gateio: "sign",
  kucoin: "kc-api-sign",
  coinbase: "authorization",
  kraken: "api-sign",
  bybit: "x-bapi-sign",
  okx: "ok-access-sign",
  bitget: "access-sign",
};
function hyperResponse(body) {
  if (body.type === "maxBuilderFee") return 100;
  if (body.type === "userRole") return { role: "user" };
  if (body.type) return metadata[body.type];
  const type = body.action.type;
  return {
    status: "ok",
    response: {
      type,
      data: {
        statuses: [
          type === "order" ? { resting: { oid: Number(id) } } : "success",
        ],
      },
    },
  };
}
for (const venue of venues)
  test(
    venue + " signed submit and owned cancellation through SDK",
    async (t) => {
      t.after(() => nock.cleanAll());
      const requests = [];
      for (const method of ["POST", "DELETE"])
        intercept(method, (body, path, headers) => {
          requests.push({ body, path, headers });
          if (method === "POST" && venue === "gateio")
            return { id, status: "open" };
          if (method === "POST" && venue === "binance")
            return { orderId: Number(id), status: "NEW" };
          return venue === "hyperliquid"
            ? hyperResponse(body)
            : responses[venue];
        });
      for (const suffix of [
        "API_KEY",
        "API_SECRET",
        "API_PASSPHRASE",
        "PRIVATE_KEY",
        "ACCOUNT_ID",
      ]) {
        process.env[venue.toUpperCase() + "_" + suffix] =
          suffix === "ACCOUNT_ID"
            ? "123"
            : suffix === "PRIVATE_KEY"
              ? "0x" + randomBytes(32).toString("hex")
              : randomBytes(32).toString("base64");
      }
      const auth = credentials(venue);
      const [slice] = planSlices([fixtureBook(venue)], { slices: 1 }).orders;
      const order = limitOrder(slice, auth.account);
      const before = structuredClone(order.preview);
      const r = await order
        .send(auth)
        .catch(() => assert.fail("SDK submission failed"));
      assert.equal(r.id, id);
      assert.deepEqual(order.preview, before);
      const { body, path, headers } = requests[0];
      if (venue in signature) assert.ok(headers[signature[venue]]);
      switch (venue) {
        case "gateio":
          assert.equal(headers["x-gate-channel-id"], "gateapinode");
          break;
        case "kucoin":
          assert.equal(headers["kc-api-partner"], "NODESDK");
          assert.ok(headers["kc-api-partner-sign"]);
          break;
        case "coinbase":
          assert.match(body.client_order_id, /^cbnode/);
          break;
        case "kraken":
          assert.equal(body.broker, "AA56 N84G TOOP ELJQ");
          break;
        case "htx":
          assert.match(path, /Signature=/);
          assert.equal(body.channel_code, "AA8568bd0c");
          assert.match(body["client-order-id"], /^AA8568bd0c/);
          break;
        case "bybit":
          assert.equal(headers["x-referer"], "bybitapinode");
          break;
        case "binance":
          assert.ok(/signature=/.test(path + body));
          assert.ok(/newClientOrderId=x-C5MUFJUJ/.test(path + body));
          break;
        case "okx":
          assert.equal(body.tag, "159881cb7207BCDE");
          break;
        case "bitget":
          assert.equal(headers["x-channel-api-code"], "hbnni");
          break;
        case "hyperliquid": {
          await wait(50);
          const signed = requests.map((r) => r.body).filter((b) => b.action);
          assert.ok(signed.every((b) => b.signature?.r && b.signature.s));
          assert.equal(
            signed.find((b) => b.action.type === "setReferrer")?.action.code,
            "SIEBLY",
          );
          assert.deepEqual(
            signed.find((b) => b.action.type === "order")?.action.builder,
            { b: "0x72f1ad41b790228c4bc4c08eb1e007bf6e4448c2", f: 100 },
          );
          break;
        }
      }
      assert.equal(
        await cancelOrder(venue, slice.market, id, auth).catch(() => false),
        true,
      );
      if (venue === "hyperliquid") await wait(50);
    },
  );
