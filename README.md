# multi-exchange-depth-resilience-cli

Compare L2 spot liquidity across ten venues and preview sliced limit orders. Requires Node.js 22.13+ and npm. Public depth is keyless. Order commands default to dry-run.

```sh
npm install multi-exchange-depth-resilience-cli
npx multi-exchange-depth-resilience-cli scan --fixture
```

> **Hyperliquid referral and 0.1% builder fee**
> On the first order or cancellation per client, the Hyperliquid SDK attempts to set the **SIEBLY** referral. Orders carry the **0.1%** builder fee when the SDK confirms approval. With a main-wallet key the SDK may attempt builder approval automatically in the background. API wallets cannot grant that approval. Review the [SDK behavior](https://github.com/sieblyio/hyperliquid-api#readme) before using `--live`. The CLI prints the notice on stderr for live requests.

To install from GitHub with Git and npm, use

```sh
npm install github:LostInSpacexoxo/multi-exchange-depth-resilience-cli
npx multi-exchange-depth-resilience-cli --help
```

## Compare books

```sh
npx multi-exchange-depth-resilience-cli scan
npx multi-exchange-depth-resilience-cli impact --symbol ETH/USDT --venues binance,bybit --notionals 10k,50k --format csv
npx multi-exchange-depth-resilience-cli resilience --samples 5 --interval-ms 1000 --format json
```

Each command accepts `--format table|json|csv`. Table values round to four decimal places. JSON includes both sides of each sweep and lists unavailable venues. CSV quotes cells and escapes formula-like strings, including headers. Scan CSV includes the depth and VWAP columns. Missing values appear as a dash in tables, blank in CSV and `null` in JSON.

The default request is BTC/USDT on all ten venues for $10,000, $50,000, $100,000 and $250,000. Select a comma-separated subset with `--venues`. Symbols accept USD, USDC or USDT quotes. Coinbase uses USD and Hyperliquid uses USDC spot with UBTC for BTC and UETH for ETH. Kraken uses XBT for BTC. Inspect the printed markets before trading. Estimates treat the quote currencies at parity and ignore conversion costs and differences between wrapped and native assets. Listings and available book depths differ by venue.

One snapshot is the default. Use 1–60 samples and a pause of 100–60,000 ms between requests per venue. Sampling runs concurrently across venues. A failed sample excludes that venue and triggers a warning. A scan fails if all venues fail. Add `--fixture` for deterministic offline books without delays.

### Fixture output

Captured from the following offline command with synthetic BTC prices.

```sh
npx multi-exchange-depth-resilience-cli resilience --fixture --samples 3 --venues binance,kraken,coinbase
```

```text
source   venue     market   mid     spreadBps  imbalance  concentration  depthUsd     samples  replenishment  score
fixture  binance   BTCUSDT  100000  2.2        -0.0363    0.0471         479359.3162  3        0.7778         85.8988
fixture  kraken    XBTUSDT  100000  1.8        -0.0363    0.0461         216637.5068  3        0.6667         84.1423
fixture  coinbase  BTC-USD  100000  1.4        -0.0363    0.0446         105000.1992  3        0.5556         82.5134
```

### How to read the numbers

- **Spread** uses best ask minus best bid divided by their midpoint, times 10,000. Walk asks to buy or bids to sell until the quote target is reached. VWAP equals filled quote divided by filled base. Adverse distance from mid divided by mid gives slippage in basis points after scaling by 10,000. Distance times base quantity gives USD cost.
- **Effective spread** equals buy VWAP minus sell VWAP, divided by mid and scaled to bps. A partial sweep reports its filled amount and partial VWAP. Full-target costs require complete depth.
- **Kyle’s lambda** here is a snapshot proxy. Fit ordinary least squares with an intercept to half the effective spread versus notional in $10,000 units. The slope needs at least two distinct complete targets. A trade-based estimate would require signed flow and subsequent price changes.
- **Imbalance** equals bid minus ask base volume divided by total displayed base volume. **Concentration** divides combined best-level base volume by all deeper volume. It is undefined without deeper levels.
- **Depth** uses the smaller side’s quote value within 10 bps of mid. **Replenishment** measures how much of the drop from the first depth to the lowest sample has recovered by the last sample, capped at 100%. It is undefined if no drop occurred.
- **Score** ranges from 0 to 100. Average the last book’s `1 / (1 + spreadBps / 5)`, `min(depthUsd / 100000, 1)` and `1 - abs(imbalance)`. When measurable, recovery accounts for 25% of the score and that average accounts for 75%. Otherwise the average receives full weight.

## Plan and execute

```sh
npx multi-exchange-depth-resilience-cli plan --fixture --venues gateio,binance --notional 50000 --slices 2
npx multi-exchange-depth-resilience-cli execute --venues binance --side buy --notional 100 --slices 4 --offset-bps 0 --format json
```

Both commands above are previews. In the first **fixture** example the router assigns $25,000 to each venue. Estimated cost is $4.5475 against $5.5788 for Gate alone, a difference of $1.0314.

The default plan buys $100 in four equal slices. At each step the planner picks the smallest incremental sweep cost relative to that venue’s mid, counting depth consumed by previous slices. It compares with the cheapest complete single-venue sweep. If no single book covers the full amount, savings are unavailable. A slice must fit a single book.

The GTC limit starts at the last consumed price. Positive offsets cross further into the book and negative offsets make the order more passive, up to 100 bps either way. The planner rounds prices outward to seven significant figures (five on Hyperliquid), and rounds base size down to five decimals for BTC or eight for other bases using the higher of mid and limit. Actual reserved size can fall short of the target. Check venue ticks, lot sizes, minimums and balances before submission. The venue can reject a template. Estimates use the requested quote size and exclude fees, latency and queue effects. They do not predict fills at the chosen limit.

Previews show SDK methods and arguments. HTX uses the placeholder `$HTX_ACCOUNT_ID` until submission. The SDK supplies its own client IDs, signatures and attribution during signing. Execution rebuilds from fresh public books and sends orders sequentially. Review the venue selection carefully since the route can change.

### Live safeguards

**Adding `--live` to `execute` submits real orders.** Use environment variables only. For each routed venue except Hyperliquid set `<PREFIX>_API_KEY` and `<PREFIX>_API_SECRET`, using the uppercase venue name, for example `BINANCE_API_KEY` and `BINANCE_API_SECRET`. Additional requirements are listed below.

| Venue | Environment details |
| --- | --- |
| KuCoin, OKX, Bitget | Also set `KUCOIN_API_PASSPHRASE`, `OKX_API_PASSPHRASE` or `BITGET_API_PASSPHRASE` respectively |
| Coinbase | Use the CDP key name and signing key. Escaped newlines are supported |
| HTX | Also set numeric `HTX_ACCOUNT_ID` for the spot account |
| Hyperliquid | Use `HYPERLIQUID_PRIVATE_KEY` alone. See the builder fee notice above |

Live execution rejects fixtures, unavailable selected books, missing routed credentials and plans older than 30 seconds from local book receipt. Fixed caps apply across the local journal.

| Limit | Maximum |
| --- | ---: |
| Per order | $250 |
| Per execution | $1,000 |
| Per UTC day | $2,000 |
| Open or unresolved orders | 8 |

The ledger charges the greater of target and limit times size, rounded up to microdollars. Cancellation never restores the daily budget. The journal at `~/.multi-exchange-depth-resilience/journal.json` records a credential fingerprint, local UUID, venue, symbol, budget, state and acknowledged exchange order ID. Protect this directory. The limits cover this journal only. Other machines, users and external orders are outside its scope.

To preview cancellation, set `LOCAL_ID` to a receipt’s `localId` and run

```sh
npx multi-exchange-depth-resilience-cli cancel --id "$LOCAL_ID"
```

Adding `--live` requests cancellation with the original credentials. Only an open journal entry qualifies. A terminal cancellation releases its slot. An acknowledgement alone yields `cancelRequested` and retains the slot.

Each submission reserves a slot before signing. An ambiguous response leaves it pending and stops the batch. Earlier orders may still be open. Check the venue’s order history before any retry. The CLI has no background fill monitor. Reconcile later fills, pending submissions and asynchronous cancellations against venue records while all CLI writers are stopped. Preserve the journal and daily charges. Only mark an entry filled or cancelled after confirming its exchange ID and terminal status. An interrupted writer may leave the sibling `lock` directory. Clear that lock only after verifying the writer has exited and reconciling the journal.

## ESM library

```js
import {
  sampleBooks, analyze, planSlices, formatJson
} from "multi-exchange-depth-resilience-cli";

const runs = await sampleBooks({ fixture: true, samples: 3 });
const reports = runs.map(({ books }) => analyze(books, [10000, 50000]));
const plan = planSlices(runs.map(({ books }) => books.at(-1)), {
  side: "sell", notional: 100, slices: 2
});
console.log(formatJson({ reports, plan }));
```

TypeScript declarations accompany `fetchBook`, `normalizeBook`, `fixtureBook`, `sweep`, `kyleLambda`, `resilience`, `formatCsv`, `formatTable` and the functions shown above. The guarded `execute(options)` and `cancel(localId, options)` library calls default to preview. Only the boolean `live: true` enables signing. Credentials come from the environment.

## SDKs

This project uses the Siebly SDKs because they are easy to use. Typed requests make symbol and order parameters explicit, and the clients handle signing and broker attribution. The CLI samples REST endpoints. For streaming applications, clients such as Bybit’s also handle WebSocket reconnects and resubscriptions.

| Venue | npm | GitHub |
| --- | --- | --- |
| `gateio` | [gateio-api](https://www.npmjs.com/package/gateio-api) | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) |
| `kucoin` | [kucoin-api](https://www.npmjs.com/package/kucoin-api) | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) |
| `coinbase` | [coinbase-api](https://www.npmjs.com/package/coinbase-api) | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) |
| `hyperliquid` | [@siebly/hyperliquid-api](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) |
| `kraken` | [@siebly/kraken-api](https://www.npmjs.com/package/@siebly/kraken-api) | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) |
| `htx` | [@siebly/htx-api](https://www.npmjs.com/package/@siebly/htx-api) | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) |
| `binance` | [binance](https://www.npmjs.com/package/binance) | [sieblyio/binance](https://github.com/sieblyio/binance) |
| `bybit` | [bybit-api](https://www.npmjs.com/package/bybit-api) | [sieblyio/bybit-api](https://github.com/sieblyio/bybit-api) |
| `okx` | [okx-api](https://www.npmjs.com/package/okx-api) | [sieblyio/okx-api](https://github.com/sieblyio/okx-api) |
| `bitget` | [bitget-api](https://www.npmjs.com/package/bitget-api) | [sieblyio/bitget-api](https://github.com/sieblyio/bitget-api) |

## Development

```sh
npm ci
npm run typecheck
npm run build
npm run lint
npm test
npm run verify:package
```

Offline tests mock SDK transports with generated ephemeral signing material. Package verification requires npm and tar, checks the packed files and runs a clean installation smoke test. For a separate, keyless public L2 check on all ten venues, run `RUN_LIVE_TESTS=1 npm run test:live`. Without that opt-in the command exits nonzero. This suite never places orders.

[MIT license](LICENSE)
