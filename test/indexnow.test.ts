import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DEFAULT_HOST, DEFAULT_KEY, DEFAULT_KEY_LOCATION, DEFAULT_URL, executeIndexNow, resolveClaudeSeoPath } from "../scripts/indexnow";

test("starts the tool with the site's own values, or those given", () => {
  const home = mkdtempSync(join(tmpdir(), "indexnow-mock-"));
  try {
    const log = join(home, "invocation.log");
    const tool = join(home, ".gemini/config/skills/seo/scripts/claude-seo");
    mkdirSync(dirname(tool), { recursive: true });
    writeFileSync(tool, `#!/bin/sh\necho "$@" > "${log}"\n`, { mode: 0o755 });
    expect(resolveClaudeSeoPath({}, home)).toBe(tool);
    expect(resolveClaudeSeoPath({ CLAUDE_SEO_PATH: "/custom/claude-seo" }, home)).toBe("/custom/claude-seo");

    expect(executeIndexNow([], { claudeSeoPath: tool, stdio: "pipe" })).toBe(0);
    const started = readFileSync(log, "utf8");
    for (const part of ["run indexnow_submit.py", `--host ${DEFAULT_HOST}`, `--key ${DEFAULT_KEY}`, `--key-location ${DEFAULT_KEY_LOCATION}`, `--urls ${DEFAULT_URL}`]) {
      expect(started).toContain(part);
    }

    const given = ["--host", "example.com", "--key", "customkey", "--urls", "https://example.com/page"];
    expect(executeIndexNow(given, { claudeSeoPath: tool, stdio: "pipe" })).toBe(0);
    for (const value of ["--host example.com", "--key customkey", "--urls https://example.com/page"]) expect(readFileSync(log, "utf8")).toContain(value);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("exits non-zero when the tool is missing", () => {
  expect(executeIndexNow([], { claudeSeoPath: "/nonexistent/path/to/claude-seo", stdio: "pipe" })).not.toBe(0);
});
