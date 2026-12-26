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
import { check, network, type Venue } from "./books.js";
import type { Side } from "./analytics.js";

export const notice =
  "Hyperliquid: SDK attempts SIEBLY referral, uses a 0.1% builder fee when approved and may auto-approve with a main wallet.";
export function credentials(venue: Venue) {
  function required(suffix: string) {
    const key = venue.toUpperCase() + "_" + suffix;
    const value = process.env[key]?.trim();
    check(value, "Missing " + key);
    return value;
  }
  if (venue === "hyperliquid") return { privateKey: required("PRIVATE_KEY") };
  const apiKey = required("API_KEY"),
    apiSecret = required("API_SECRET").replaceAll("\\n", "\n");
  const apiPass = ["kucoin", "okx", "bitget"].includes(venue)
    ? required("API_PASSPHRASE")
    : undefined;
  const account = venue === "htx" ? required("ACCOUNT_ID") : undefined;
  if (account) check(/^\d+$/.test(account), "Invalid HTX_ACCOUNT_ID");
  return { apiKey, apiSecret, apiPass, account };
}
type Auth = ReturnType<typeof credentials>;
const gate = (c: Auth) =>
  new Gate({ apiKey: c.apiKey, apiSecret: c.apiSecret }, network);
const kucoin = (c: Auth) =>
  new Kucoin(
    { apiKey: c.apiKey, apiSecret: c.apiSecret, apiPassphrase: c.apiPass },
    network,
  );
const coinbase = (c: Auth) =>
  new Coinbase({ apiKey: c.apiKey, apiSecret: c.apiSecret }, network);
const htx = (c: Auth) =>
  new Htx({ apiKey: c.apiKey, apiSecret: c.apiSecret }, network);
const hyper = (c: Auth) =>
  new Hyperliquid({ privateKey: c.privateKey }, network);
const kraken = (c: Auth) =>
  new Kraken({ apiKey: c.apiKey, apiSecret: c.apiSecret }, network);
const binance = (c: Auth) =>
  new Binance(
    { api_key: c.apiKey, api_secret: c.apiSecret, disableTimeSync: true },
    network,
  );
const bybit = (c: Auth) =>
  new Bybit({ key: c.apiKey, secret: c.apiSecret }, network);
const okx = (c: Auth) =>
  new Okx(
    { apiKey: c.apiKey, apiSecret: c.apiSecret, apiPass: c.apiPass },
    network,
  );
const bitget = (c: Auth) =>
  new Bitget(
    { apiKey: c.apiKey, apiSecret: c.apiSecret, apiPass: c.apiPass },
    network,
  );

export interface Limit {
  venue: Venue;
  market: string;
  side: Side;
  price: string;
  size: string;
}
export interface Preview {
  method: string;
  payload: Record<string, unknown>;
}
interface Submission {
  id: string;
  filled: boolean;
}
function accepted(id: unknown, filled = false): Submission {
  check(
    (typeof id === "string" && /^[\w-]{1,128}$/.test(id)) ||
      (typeof id === "number" && Number.isSafeInteger(id) && id > 0),
    "Missing order ID",
  );
  return { id: String(id), filled };
}
function order<const P extends Record<string, unknown>>(
  method: string,
  payload: P,
  submit: (p: P, c: Auth) => Promise<Submission>,
) {
  return {
    preview: { method, payload } as Preview,
    send: (auth: Auth) => submit(structuredClone(payload), auth),
  };
}
// Let the SDK populate all client IDs, broker fields and signatures.
export function limitOrder(
  { venue, market: symbol, side, price, size }: Limit,
  account = "$HTX_ACCOUNT_ID",
) {
  const upper = side === "buy" ? "BUY" : "SELL";
  switch (venue) {
    case "gateio":
      return order(
        "submitSpotOrder",
        {
          currency_pair: symbol,
          account: "spot",
          side,
          type: "limit",
          amount: size,
          price,
          time_in_force: "gtc",
        },
        async (p, c) => {
          const r = await gate(c).submitSpotOrder(p);
          return accepted(r.id, r.status === "closed");
        },
      );
    case "kucoin":
      return order(
        "submitHFOrder",
        { symbol, type: "limit", side, price, size, timeInForce: "GTC" },
        async (p, c) => {
          const r = await kucoin(c).submitHFOrder(p);
          check(String(r.code) === "200000", "Order rejected");
          return accepted(r.data.orderId);
        },
      );
    case "coinbase":
      return order(
        "submitOrder",
        {
          product_id: symbol,
          side: upper,
          order_configuration: {
            limit_limit_gtc: {
              base_size: size,
              limit_price: price,
              post_only: false,
            },
          },
        },
        async (p, c) => {
          const r = await coinbase(c).submitOrder(p);
          return accepted(r.success && r.success_response?.order_id);
        },
      );
    case "hyperliquid":
      return order(
        "submitLimitOrder",
        { symbol, side, price, size, timeInForce: "GTC" },
        async (p, c) => {
          const r = await hyper(c).submitLimitOrder(p);
          check(r.status === "ok", "Order rejected");
          const s = r.response.data.statuses[0];
          if ("filled" in s) return accepted(s.filled.oid, true);
          return accepted("resting" in s && s.resting.oid);
        },
      );
    case "kraken":
      return order(
        "submitOrder",
        {
          pair: symbol,
          type: side,
          ordertype: "limit",
          price,
          volume: size,
          timeinforce: "GTC",
        },
        async (p, c) => {
          const r = await kraken(c).submitOrder(p);
          return accepted(!r.error.length && r.result.txid[0]);
        },
      );
    case "htx":
      return order(
        "submitOrder",
        {
          "account-id": account,
          symbol,
          type: side === "buy" ? "buy-limit" : "sell-limit",
          price,
          amount: size,
        },
        async (p, c) => {
          const r = await htx(c).submitOrder(p);
          return accepted(r.status === "ok" && r.data);
        },
      );
    case "binance":
      return order(
        "submitNewOrder",
        {
          symbol,
          side: upper,
          type: "LIMIT",
          quantity: size,
          price,
          timeInForce: "GTC",
          newOrderRespType: "RESULT",
        },
        async (p, c) => {
          const r = await binance(c).submitNewOrder(p);
          return accepted(r.orderId, r.status === "FILLED");
        },
      );
    case "bybit":
      return order(
        "submitOrder",
        {
          category: "spot",
          symbol,
          side: side === "buy" ? "Buy" : "Sell",
          orderType: "Limit",
          qty: size,
          price,
          timeInForce: "GTC",
        },
        async (p, c) => {
          const r = await bybit(c).submitOrder(p);
          return accepted(r.retCode === 0 && r.result.orderId);
        },
      );
    case "okx":
      return order(
        "submitOrder",
        {
          instId: symbol,
          tdMode: "cash",
          side,
          ordType: "limit",
          sz: size,
          px: price,
        },
        async (p, c) => {
          const [r] = await okx(c).submitOrder(p);
          return accepted(r.sCode === "0" && r.ordId);
        },
      );
    case "bitget":
      return order(
        "spotSubmitOrder",
        { symbol, side, orderType: "limit", force: "gtc", price, size },
        async (p, c) => {
          const r = await bitget(c).spotSubmitOrder(p);
          return accepted(r.code === "00000" && r.data.orderId);
        },
      );
  }
}
export async function cancelOrder(
  venue: Venue,
  symbol: string,
  id: string,
  c: Auth,
) {
  switch (venue) {
    case "gateio": {
      const r = await gate(c).cancelSpotOrder({
        order_id: id,
        currency_pair: symbol,
      });
      return r.id === id && r.status === "cancelled";
    }
    case "kucoin": {
      const r = await kucoin(c).cancelHFOrder({ orderId: id, symbol });
      return String(r.code) === "200000" && r.data.orderId === id;
    }
    case "coinbase": {
      const [r] = (await coinbase(c).cancelOrders({ order_ids: [id] })).results;
      return r.success && r.order_id === id;
    }
    case "hyperliquid": {
      const r = await hyper(c).cancelOrders({
        cancels: [{ a: symbol, o: Number(id) }],
      });
      return r.status === "ok" && r.response.data.statuses[0] === "success";
    }
    case "kraken": {
      const r = await kraken(c).cancelOrder({ txid: id });
      return !r.error.length && r.result.count === 1 && !r.result.pending;
    }
    case "htx": {
      const r = await htx(c).cancelOrderById({ orderId: id });
      return r.status === "ok" && r.data === id;
    }
    case "binance": {
      const r = await binance(c).cancelOrder({ orderId: id, symbol });
      return String(r.orderId) === id && r.status === "CANCELED";
    }
    case "bybit": {
      const r = await bybit(c).cancelOrder({
        category: "spot",
        symbol,
        orderId: id,
      });
      return r.retCode === 0 && r.result.orderId === id;
    }
    case "okx": {
      const [r] = await okx(c).cancelOrder({ instId: symbol, ordId: id });
      return r.sCode === "0" && r.ordId === id;
    }
    case "bitget": {
      const r = await bitget(c).spotCancelOrder({ symbol, orderId: id });
      return r.code === "00000" && r.data.orderId === id;
    }
  }
}
