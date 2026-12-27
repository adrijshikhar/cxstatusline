/** What keeps a live run away from the developer's own files. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCodex } from "./live/harness";

const saved = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, CODEX_BIN: process.env.CODEX_BIN };
let sandbox = "";

// A temporary folder of the test's own, so that anything the harness leaves behind shows.
beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "harness-test-"));
  process.env.TMPDIR = sandbox;
  delete process.env.CODEX_BIN;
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
  test.each(["HOME", "CODEX_HOME", "XDG_ANYTHING"])("cannot replace %s", async (name) => {
    await expect(runCodex({ ...run, env: { [name]: "/elsewhere" } })).rejects.toThrow(`env may not set ${name}`);
    expect(homes()).toEqual([]);
  });
});
