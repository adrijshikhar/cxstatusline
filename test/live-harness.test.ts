/** The parts of the live harness that need no real Codex. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHome, runCodex, stockCodex } from "./live/harness";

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

describe("clean-up after an error", () => {
  test("a home whose Git set-up fails is removed", () => {
    process.env.PATH = sandbox;
    expect(() => createHome()).toThrow();
    expect(homes()).toEqual([]);
  });

  test("a home the run made is removed when Codex cannot start", async () => {
    await expect(runCodex(run)).rejects.toThrow();
    expect(homes()).toEqual([]);
  });
});

describe("the run's environment", () => {
  test.each(["HOME", "CODEX_HOME", "XDG_CONFIG_HOME", "XDG_ANYTHING"])("cannot replace %s", async (name) => {
    await expect(runCodex({ ...run, env: { [name]: "/elsewhere" } })).rejects.toThrow(`env may not set ${name}`);
    expect(homes()).toEqual([]);
  });
});

describe("stockCodex", () => {
  test("does not cache a download that cannot say its version", async () => {
    const bin = join(sandbox, "bin");
    mkdirSync(bin);
    // Stands in for `npm install --prefix <folder> ...`, delivering a Codex that fails to run.
    writeFileSync(join(bin, "npm"), `#!/bin/sh\nmkdir -p "$3/node_modules/.bin"\nprintf '#!/bin/sh\\nexit 1\\n' > "$3/node_modules/.bin/codex"\nchmod +x "$3/node_modules/.bin/codex"\n`);
    chmodSync(join(bin, "npm"), 0o755);
    process.env.PATH = `${bin}:/bin:/usr/bin`;
    await expect(stockCodex("9.9.9")).rejects.toThrow("does not run");
    expect(readdirSync(join(sandbox, "cxstatusline-stock-codex")).filter((name) => name !== "npm-cache")).toEqual([]);
  });
});
