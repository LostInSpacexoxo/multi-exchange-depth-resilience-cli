# Depth resilience CLI v0.1.0

## Goal
Compare L2 sweep costs and replenishment across ten Siebly SDKs from a typed ESM library and CLI. Preview and optionally submit bounded slices.

## Decisions
- Use SDK clients directly for public depth, signed limit orders and cancellations. Preserve SDK defaults and disclose Hyperliquid fees. Map symbols explicitly and label quote currencies.
- Normalize and validate books. Report incomplete fills separately, regress complete impacts on quote size and document the deterministic score. Support fixtures, sampling and table, JSON and safe CSV output.
- Compare marginal slice costs against a single venue while consuming displayed depth. Preview SDK method arguments. Require explicit live intent, environment credentials, fixed risk limits and a durable local journal. Reserve before submission and fail closed on ambiguous outcomes.
- Fix risk budgets at $250 per order, $1,000 per execution and $2,000 per UTC day. Count pending submissions and unconfirmed cancellation requests against the eight open slots. Only a terminal response releases a slot automatically.

## Acceptance criteria
All six commands and typed exports work. No secrets in output, arbitrary order cancellation, implicit live trading, telemetry or postinstall. All ten transports preserve attribution. Package ships only public assets, works when installed and includes MIT terms and usage documentation.

## Test plan
Test numeric edge cases, normalization, rendering, routing, CLI, journal safety and actual SDK signing with mocked transports offline. Add an opt-in public depth suite, verify its unset gate only in this workspace. Run typecheck, build, lint, offline tests and packed installation smoke checks.
