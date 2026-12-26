import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(), "resilience-pack-"));
const name = "multi-exchange-depth-resilience-cli";
const run = (cmd, args, cwd = root) =>
  execFileSync(cmd, args, { cwd, encoding: "utf8", timeout: 120000 });
try {
  run("npm", ["pack", "--silent", "--pack-destination", root], process.cwd());
  const tarball = join(root, name + "-0.1.0.tgz");
  const files = run("tar", ["-tzf", tarball]).trim().split("\n");
  for (const required of [
    "package.json",
    "README.md",
    "LICENSE",
    "dist/index.js",
    "dist/index.d.ts",
    "dist/cli.js",
  ])
    assert.ok(files.includes("package/" + required));
  for (const file of files) {
    assert.match(
      file,
      /^package\/(?:package\.json|README\.md|LICENSE|dist\/(?:index|analytics|books|cli|orders|planner|journal|executor|format)\.(?:js|d\.ts))$/,
    );
    const content = run("tar", ["-xOzf", tarball, file]);
    const forbidden =
      /\/workspace\b|\/home\/box\b|-----BEGIN [^-]*PRIVATE KEY-----|(?:gh[pousr]_|github_pat_|npm_)[\w-]{25,}|AKIA[A-Z\d]{16}|(?:api[_-]?(?:secret|key|passphrase)|password|private[_-]?key|token|_authToken)\s*["']?\s*[:=]\s*["'][^"'\n]{6,}["']/i;
    assert.ok(
      !forbidden.test(content),
      "Sensitive or local material in " + file,
    );
  }
  const app = join(root, "consumer");
  mkdirSync(app);
  writeFileSync(
    join(app, "package.json"),
    JSON.stringify({ name: "smoke", private: true, type: "module" }),
  );
  run(
    "npm",
    ["install", "--no-audit", "--no-fund", "--ignore-scripts", tarball],
    app,
  );
  const cli = join(app, "node_modules", ".bin", name);
  assert.match(run(cli, ["--help"], app), /resilience.*Show depth/);
  const report = JSON.parse(
    run(cli, ["scan", "--fixture", "--format", "json"], app),
  );
  assert.equal(report.reports.length, 10);
  run(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
 import { analyze,fixtureBook,execute,cancel,sweep,planSlices,kyleLambda,resilience,formatCsv,formatJson,fetchBook } from '${name}'
 import assert from 'node:assert/strict'
 assert.equal(analyze([fixtureBook('binance')]).costs.length,4)
 assert.ok([execute,cancel,sweep,planSlices,kyleLambda,resilience,formatCsv,formatJson,fetchBook].every(f=>typeof f==='function'))
 `,
    ],
    app,
  );
  console.log(
    files.length +
      " package files checked. Clean install, CLI help, fixture scan and ESM import passed.",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
