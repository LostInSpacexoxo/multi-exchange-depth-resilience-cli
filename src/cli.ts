#!/usr/bin/env node
import { Command, Option } from "commander";
import { analyze, defaultNotionals } from "./analytics.js";
import { check, InputError, sampleBooks, venues, type Venue } from "./books.js";
import { execute, cancel } from "./executor.js";
import { notice } from "./orders.js";
import { formatCsv, formatJson, formatTable } from "./format.js";
import type { PlanOptions } from "./planner.js";

const program = new Command()
  .name("multi-exchange-depth-resilience-cli")
  .version("0.1.0")
  .description(
    "Compare L2 spot liquidity and preview sliced orders. Dry-run by default.",
  )
  .addHelpText("after", "\n" + notice + "\nVenues: " + venues.join(", "))
  .configureOutput({
    writeErr: () => console.error("Invalid arguments. See --help."),
  });
type Output = { format: "table" | "csv" | "json" };
interface Options extends Output, PlanOptions {
  fixture?: boolean;
  symbol: string;
  venues: Venue[];
  samples: number;
  intervalMs: number;
  notionals?: number[];
  live?: boolean;
}
function output(command: Command) {
  return command.addOption(
    new Option("--format <format>", "output format")
      .choices(["table", "json", "csv"])
      .default("table"),
  );
}
function print(
  { format }: Output,
  value: unknown,
  rows: Record<string, unknown>[],
) {
  console.log(
    format === "json"
      ? formatJson(value)
      : format === "csv"
        ? formatCsv(rows)
        : formatTable(rows),
  );
}
function amount(text: string) {
  const match = /^\$?(\d+(?:\.\d+)?)([km]?)$/i.exec(text.trim());
  check(match, "Invalid dollar amount");
  return (
    Number(match[1]) * ({ k: 1000, m: 1000000 }[match[2].toLowerCase()] ?? 1)
  );
}
function market(command: Command) {
  return output(command)
    .option(
      "--symbol <pair>",
      "BASE/USDT, BASE/USDC or BASE/USD",
      (s) => s.toUpperCase(),
      "BTC/USDT",
    )
    .option(
      "--venues <list>",
      "comma-separated venues",
      (s) => s.toLowerCase().split(","),
      [...venues],
    )
    .option("--fixture", "deterministic offline data")
    .option("--samples <n>", "snapshots per venue", Number, 1)
    .option(
      "--interval-ms <ms>",
      "pause between public snapshots",
      Number,
      1000,
    );
}
for (const [name, description] of [
  ["scan", "Compare venues across all notionals"],
  ["impact", "Show VWAP and sweep costs by side"],
  ["resilience", "Show depth quality and sampled recovery"],
]) {
  market(program.command(name).description(description))
    .option(
      "--notionals <list>",
      "comma-separated USD amounts",
      (s) => s.split(",").map(amount),
      [...defaultNotionals],
    )
    .action(async (options: Options) => {
      const runs = await sampleBooks(options);
      const reports = runs.flatMap((r) =>
        r.books.length ? [analyze(r.books, options.notionals)] : [],
      );
      const unavailable = runs
        .filter((r) => !r.books.length)
        .map((r) => r.venue);
      if (unavailable.length)
        console.error("Depth unavailable on " + unavailable.join(", "));
      check(reports.length, "No usable depth");
      const source = options.fixture ? "fixture" : "public";
      const rows = reports.flatMap(
        ({
          venue,
          market,
          mid,
          spreadBps,
          score,
          concentration,
          imbalance,
          depthUsd,
          replenishment,
          samples,
          costs,
          lambda,
        }): Record<string, unknown>[] => {
          const common = { source, venue, market };
          const quality = {
            imbalance,
            concentration,
            depthUsd,
            samples,
            replenishment,
            score,
          };
          if (name === "resilience")
            return [{ ...common, mid, spreadBps, ...quality }];
          return costs.map(({ notional, buy, sell, effectiveSpreadBps }) => ({
            ...common,
            notional,
            spreadBps,
            effectiveSpreadBps,
            buyBps: buy.slippageBps,
            sellBps: sell.slippageBps,
            buyUsd: buy.slippageUsd,
            sellUsd: sell.slippageUsd,
            lambda,
            ...(name === "scan" && options.format === "csv"
              ? { ...quality, mid }
              : {}),
            ...(name === "impact" || options.format === "csv"
              ? {
                  buyVwap: buy.vwap,
                  sellVwap: sell.vwap,
                  buyFilled: buy.filledUsd,
                  sellFilled: sell.filledUsd,
                }
              : { score }),
          }));
        },
      );
      print(
        options,
        { source, symbol: options.symbol, reports, unavailable },
        rows,
      );
    });
}
function enableLive(command: Command) {
  return command
    .option("--live", "send signed requests with environment credentials")
    .addHelpText("after", "\n" + notice);
}
for (const name of ["plan", "execute"]) {
  const command = market(
    program
      .command(name)
      .description(
        name === "plan"
          ? "Preview GTC slices"
          : "Preview slices or submit with --live",
      ),
  )
    .addOption(
      new Option("--side <side>").choices(["buy", "sell"]).default("buy"),
    )
    .option("--notional <amount>", "total USD target", amount, 100)
    .option("--slices <n>", "number of orders", Number, 4)
    .option(
      "--offset-bps <bps>",
      "positive for more aggressive limits",
      Number,
      0,
    );
  if (name === "execute") enableLive(command);
  command.action(async (options: Options) => {
    const result = await execute({
      ...options,
      live: name === "execute" && options.live === true,
    });
    const { plan, live, receipts, unavailable } = result;
    if (unavailable.length)
      console.error("Depth unavailable on " + unavailable.join(", "));
    const rows = plan.orders.map((o, i) => ({
      mode: live ? "LIVE" : "dry-run",
      source: plan.fixture ? "fixture" : "public",
      slice: i + 1,
      venue: o.venue,
      market: o.market,
      side: o.side,
      usd: o.notional,
      price: o.price,
      size: o.size,
      costUsd: o.estimatedSlippageUsd,
      totalCostUsd: plan.estimatedSlippageUsd,
      singleVenue: plan.singleVenue?.venue,
      singleUsd: plan.singleVenue?.slippageUsd,
      savingsUsd: plan.savingsUsd,
      ...(live ? receipts[i] : {}),
      ...o.preview,
    }));
    print(options, result, rows);
  });
}
enableLive(
  output(
    program
      .command("cancel")
      .description("Preview or request cancellation of an owned order"),
  ),
)
  .requiredOption("--id <uuid>", "local journal ID from execute")
  .action(async (options: Output & { id: string; live?: boolean }) => {
    const result = await cancel(options.id, options);
    print(options, result, [
      { mode: result.live ? "LIVE" : "dry-run", ...result },
    ]);
  });
if (process.argv.slice(2).includes("--live")) console.error(notice);
try {
  await program.parseAsync();
} catch (error) {
  console.error(
    error instanceof InputError
      ? error.message
      : "Command failed. Check options, permissions and order journal.",
  );
  process.exitCode = 1;
}
