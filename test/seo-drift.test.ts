import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_URL, executeDrift, resolveClaudeSeoPath, USAGE } from "../scripts/seo-drift";

const script = join(import.meta.dir, "..", "scripts", "seo-drift.ts");

/** What the tool is started with, and the exit code. */
function drift(...args: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "seo-mock-"));
  try {
    const log = join(dir, "invocation.log");
    const claudeSeoPath = join(dir, "claude-seo");
    writeFileSync(claudeSeoPath, `#!/bin/sh\necho "$@" > "${log}"\n`, { mode: 0o755 });
    return [executeDrift(args, { claudeSeoPath, stdio: "pipe" }), readFileSync(log, "utf8").trim()];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("seo-drift CLI helper", () => {
  test.each([
    [["--help"], 0, USAGE],
    [[], 1, USAGE],
    [["invalid-action"], 1, 'Invalid action: "invalid-action"'],
  ])("%j exits with %d", (args, status, said) => {
    const result = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
    expect(result.status).toBe(status);
    expect(status === 0 ? result.stdout : result.stderr).toContain(said);
  });

  test("finds the tool by CLAUDE_SEO_PATH, else in the .claude skills folder", () => {
    expect(resolveClaudeSeoPath({ CLAUDE_SEO_PATH: "/custom/claude-seo" }, "/home")).toBe("/custom/claude-seo");
    expect(resolveClaudeSeoPath({}, "/home")).toBe("/home/.claude/skills/seo/scripts/claude-seo");
  });

  test.each([
    [["baseline"], `run drift_baseline.py --skip-cwv ${DEFAULT_URL}`],
    [["capture", "https://example.com"], "run drift_baseline.py --skip-cwv https://example.com"],
    [["compare", "--verbose", "localhost:4321"], "run drift_compare.py --skip-cwv http://localhost:4321 --verbose"],
  ])("%j starts it with %s", (args, started) => {
    expect(drift(...args)).toEqual([0, started]);
  });

  test("exits non-zero when the tool is missing", () => {
    expect(executeDrift(["baseline"], { claudeSeoPath: "/nonexistent/path/to/claude-seo", stdio: "pipe" })).toBe(1);
  });
});
