import { tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { formatCsv, formatTable, formatJson } from "../dist/index.js";
function cli(...args) {
  const home = mkdtempSync(join(tmpdir(), "depth-cli-"));
  try {
    return spawnSync(process.execPath, ["dist/cli.js", ...args], {
      encoding: "utf8",
      timeout: 15000,
      env: { HOME: home, PATH: process.env.PATH },
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}
test("CSV escapes strings and headers including hidden formula prefixes", () => {
  const csv = formatCsv([
    {
      "=x": "  +1",
      b: "-1",
      c: "@x",
      d: "\tcmd",
      e: 'x",\ny',
      f: -2,
      g: "\uFEFF=1",
    },
  ]);
  assert.equal(
    csv,
    '"\'=x","b","c","d","e","f","g"\r\n"\'  +1","\'-1","\'@x","\'\tcmd","x"",\ny","-2","\'\uFEFF=1"',
  );
  assert.deepEqual(JSON.parse(formatJson([1])), [1]);
  const lines = formatTable([
    { a: "a", b: 1 },
    { a: "bbb", b: 2 },
  ]).split("\n");
  assert.equal(lines[1].indexOf("1"), lines[2].indexOf("2"));
});
test("scan, impact and resilience render fixture analytics", () => {
  const scan = cli("scan", "--fixture", "--format", "json");
  assert.equal(scan.status, 0, scan.stderr);
  const data = JSON.parse(scan.stdout);
  assert.equal(data.reports.length, 10);
  assert.deepEqual(
    data.reports[0].costs.map((r) => r.notional),
    [10000, 50000, 100000, 250000],
  );
  const impact = cli(
    "impact",
    "--fixture",
    "--venues",
    "binance",
    "--notionals",
    "10k,20k",
    "--format",
    "csv",
  );
  assert.equal(impact.stdout.trim().split("\n").length, 3);
  assert.match(impact.stdout, /buyBps/);
  const resilience = cli(
    "resilience",
    "--fixture",
    "--samples",
    "3",
    "--venues",
    "okx",
  );
  assert.match(resilience.stdout, /replenishment/);
  assert.match(resilience.stdout, /fixture/);
});
test("plan and execute dry runs agree and contain previews", () => {
  const args = [
    "--venues",
    "gateio",
    "--fixture",
    "--format",
    "json",
    "--side",
    "sell",
    "--notional",
    "200",
    "--slices",
    "2",
  ];
  const plan = cli("plan", ...args);
  const execution = cli("execute", ...args);
  assert.equal(plan.status, 0, plan.stderr);
  assert.equal(plan.stdout, execution.stdout);
  const data = JSON.parse(plan.stdout);
  assert.equal(data.live, false);
  assert.equal(data.plan.orders[0].preview.payload.side, "sell");
});
test("CLI fails closed, discloses live fees and never echoes unsupported arguments", () => {
  for (const args of [
    ["execute", "--fixture", "--live"],
    ["cancel", "--id", randomUUID(), "--live"],
  ]) {
    const result = cli(...args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /SIEBLY.*0.1%/);
  }
  const value = randomUUID();
  const bad = cli("execute", "--fixture", "--api-key=" + value);
  assert.notEqual(bad.status, 0);
  assert.ok(!(bad.stdout + bad.stderr).includes(value));
  assert.notEqual(cli("plan", "--fixture", "--live").status, 0);
});
