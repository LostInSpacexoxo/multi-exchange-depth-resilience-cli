import { randomUUID, createHash } from "node:crypto";
import { Decimal } from "decimal.js";
import {
  check,
  InputError,
  marketSymbol,
  sampleBooks,
  type SamplingOptions,
} from "./books.js";
import { locked, readJournal, type Entry } from "./journal.js";
import { cancelOrder, credentials, limitOrder } from "./orders.js";
import { planSlices, settings, type PlanOptions } from "./planner.js";

export const caps = Object.freeze({
  order: 250,
  session: 1000,
  daily: 2000,
  open: 8,
});
const accountId = (c: ReturnType<typeof credentials>) =>
  createHash("sha256")
    .update(JSON.stringify([c.apiKey ?? c.privateKey, c.account]))
    .digest("hex");
const today = () => new Date().toISOString().slice(0, 10);
export interface ExecuteOptions extends PlanOptions, SamplingOptions {
  live?: boolean;
}
export interface Receipt {
  localId: string;
  venue: Entry["venue"];
  orderId: string;
  filled: boolean;
}

export async function execute(options: ExecuteOptions = {}) {
  const live = options.live === true;
  const params = settings(options);
  if (live) {
    check(!options.fixture, "Live execution rejects fixture data");
    check(params.notional <= caps.session, "Session cap exceeded");
    check(
      params.notional / params.slices <= caps.order,
      "Per-order cap exceeded",
    );
    check(params.slices <= caps.open, "Open order cap exceeded");
  }
  const runs = await sampleBooks(options);
  const unavailable = runs.filter((r) => !r.books.length).map((r) => r.venue);
  check(
    !live || !unavailable.length,
    "Live execution requires depth on every selected venue",
  );
  const books = runs.flatMap((r) => r.books.slice(-1));
  const plan = planSlices(books, params);
  const receipts: Receipt[] = [];
  const result = { live, plan, unavailable, receipts };
  if (!live) return result;
  check(!plan.fixture, "Live execution rejects fixture data");
  // Always recompute from public books. Never submit externally supplied previews.
  const batch = plan.orders.map((order) => {
    const auth = credentials(order.venue);
    const value = new Decimal(order.price).times(order.size);
    check(value.gt(0) && value.lte(caps.order), "Limit exceeds order cap");
    const micros = Decimal.max(value, order.notional)
      .times(1e6)
      .ceil()
      .toNumber();
    return { order, auth, micros, request: limitOrder(order, auth.account) };
  });
  const total = batch.reduce((sum, b) => sum + b.micros, 0);
  check(total <= caps.session * 1e6, "Rounded session cap exceeded");
  return locked(async (entries, save) => {
    const open = entries.filter(
      (e) => e.state !== "filled" && e.state !== "cancelled",
    );
    check(open.length + batch.length <= caps.open, "Open order cap exceeded");
    const day = today();
    const spent = entries
      .filter((e) => e.day === day)
      .reduce((sum, e) => sum + e.micros, 0);
    check(spent + total <= caps.daily * 1e6, "Daily cap exceeded");
    for (const { order, auth, micros, request } of batch) {
      check(
        day === today() &&
          books.every((b) => Date.now() - b.timestamp <= 30000),
        "Expired plan, inspect journal before retrying",
      );
      const entry: Entry = {
        day,
        localId: randomUUID(),
        account: accountId(auth),
        state: "pending",
        venue: order.venue,
        symbol: plan.symbol,
        micros,
      };
      entries.push(entry);
      save();
      try {
        const { id, filled } = await request.send(auth);
        entry.orderId = id;
        entry.state = filled ? "filled" : "open";
        save();
        receipts.push({
          localId: entry.localId,
          venue: entry.venue,
          orderId: id,
          filled,
        });
      } catch {
        throw new InputError(
          "Submission uncertain for " +
            entry.localId +
            ". Stop and reconcile the journal before retrying.",
        );
      }
    }
    return result;
  });
}
export async function cancel(
  localId: string,
  { live = false }: { live?: boolean } = {},
) {
  function owned(entries: Entry[]) {
    const e = entries.find((e) => e.localId === localId && e.state === "open");
    check(e && e.orderId, "No open owned order with this local ID");
    return {
      venue: e.venue,
      market: marketSymbol(e.venue, e.symbol),
      orderId: e.orderId,
      entry: e,
    };
  }
  if (live !== true) {
    const { venue, market, orderId } = owned(readJournal());
    return { live: false, venue, market, orderId, localId };
  }
  return locked(async (entries, save) => {
    const { entry, venue, market, orderId } = owned(entries);
    const auth = credentials(venue);
    check(accountId(auth) === entry.account, "Original account required");
    const accepted = await cancelOrder(venue, market, orderId, auth).catch(
      () => false,
    );
    check(accepted, "Cancellation unconfirmed, check venue and journal");
    // Only these SDK responses establish a terminal result. The others
    // acknowledge the request while the order may still be executable.
    entry.state = ["gateio", "kraken", "binance", "hyperliquid"].includes(venue)
      ? "cancelled"
      : "cancelRequested";
    save();
    return { live: true, venue, market, orderId, localId, state: entry.state };
  });
}
