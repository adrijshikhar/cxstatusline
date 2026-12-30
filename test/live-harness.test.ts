/** What keeps a live run away from the developer's own files. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runCodex } from "./live/harness";
import { installedBinary, stockCache } from "./live/stock";

const saved = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR };

test("the live download cache is a sibling of the suite scratch folder", () => {
  expect(stockCache).toBe(join(dirname(saved.TMPDIR!), "cxstatusline-stock-codex"));
});

let sandbox = "";

// A temporary folder of the test's own, so that anything the harness leaves behind shows.
beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "harness-test-"));
  process.env.TMPDIR = sandbox;
});

afterEach(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(sandbox, { recursive: true, force: true });
});

const homes = () => readdirSync(sandbox).filter((name) => name.startsWith("cxh-"));
const run = { codex: "/nonexistent/codex", columns: 80, rows: 24, steps: [] };

describe("the run's environment", () => {
  test.each(["HOME", "CODEX_HOME", "XDG_ANYTHING", "UserProfile", "appdata", "LOCALAPPDATA", "TEMP", "Tmp"])("cannot replace %s", async (name) => {
    await expect(runCodex({ ...run, env: { [name]: "/elsewhere" } })).rejects.toThrow(`env may not set ${name}`);
    expect(homes()).toEqual([]);
  });
});

test("only explicit harness requests use CODEX_BIN, leaving it untouched", () => {
  const chosen = join(sandbox, "chosen");
  const cached = installedBinary(join(sandbox, "cxstatusline-stock-codex", "0.0.1"));
  mkdirSync(dirname(cached), { recursive: true });
  writeFileSync(cached, "");
  writeFileSync(chosen, "");
  // A separate module cache and environment keep this offline and out of the shared stock cache.
  const probe = (env: Record<string, string>, source: string) => Bun.spawnSync([
    process.execPath, "-e", `import { stockCodex } from ${JSON.stringify(join(import.meta.dir, "live/stock.ts"))}; ${source}`,
  ], { cwd: sandbox, env: { HOME: sandbox, TMPDIR: sandbox, TMP: sandbox, TEMP: sandbox, PATH: sandbox, ...env } });
  const result = probe({ CODEX_BIN: chosen, CODEX_VERSION: "0.0.1" }, `
    // No npm or Node is on PATH, so latest must fail rather than pick the override.
    const offline = await stockCodex("latest").then(() => false, () => true);
    console.log(JSON.stringify([await stockCodex(), await stockCodex("0.0.1"), offline,
      await stockCodex("CODEX_BIN"), process.env.CODEX_BIN]));
  `);
  expect(result.exitCode, result.stderr.toString()).toBe(0);
  expect(JSON.parse(result.stdout.toString())).toEqual([cached, cached, true, chosen, chosen]);
  for (const path of ["", "codex", join(sandbox, "missing")]) {
    const denied = probe(path ? { CODEX_BIN: path } : {}, 'await stockCodex("CODEX_BIN")');
    expect(denied.exitCode).not.toBe(0);
    expect(denied.stderr.toString()).toContain("CODEX_BIN must be an absolute path");
  }
});
