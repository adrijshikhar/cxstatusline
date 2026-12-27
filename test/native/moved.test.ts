import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { hookReply, MOVED, removedCommand } from "../../src/commands/moved";
import { WRAPPER_MARKER_V2 } from "../../src/legacy/patched-setup";
import { hookEntry } from "../legacy/patched-build";
import { resolvePaths } from "../../src/paths";
import { tmpEnv } from "../helpers";

let roots: string[] = [];
afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots = [];
});

function home() {
  const { env, root } = tmpEnv();
  roots.push(root);
  return { env, root, paths: resolvePaths(env) };
}

function write(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const REPLY = JSON.stringify({
  systemMessage: "cxstatusline no longer needs a patched Codex. Run `cxstatusline install` to move over.",
});

describe("hookReply", () => {
  test("says nothing on a machine the patched build never touched", () => {
    expect(hookReply(home().env)).toBe("");
  });

  test("points at install when our SessionStart hook is still there", () => {
    const { env, paths } = home();
    write(paths.hooksFile, JSON.stringify({ hooks: { SessionStart: [hookEntry("/abs/cxstatusline")] } }));
    expect(hookReply(env)).toBe(REPLY);
    expect(JSON.parse(REPLY).systemMessage).toBe(MOVED);
  });

  test("points at install when the patched launcher is still there, without running it", () => {
    const { env, root, paths } = home();
    const ran = join(root, "ran");
    write(paths.wrapperPath, `#!/bin/sh\n${WRAPPER_MARKER_V2}\ntouch '${ran}'\n`);
    chmodSync(paths.wrapperPath, 0o755);
    expect(hookReply(env)).toBe(REPLY);
    expect(existsSync(ran)).toBe(false);
  });

  test("says nothing, and does not throw, without a usable home", () => {
    const { root } = home();
    write(join(root, "a-file"), "");
    expect(hookReply({})).toBe("");
    expect(hookReply({ HOME: join(root, "missing") })).toBe("");
    expect(hookReply({ HOME: join(root, "a-file") })).toBe("");
  });
});

describe("removedCommand", () => {
  const removed: readonly (readonly [string, RegExp])[] = [
    ["patch", /cxstatusline install/],
    ["patch --force", /cxstatusline install/],
    ["patch --simulate-drift 0.151.0", /cxstatusline install/],
    ["policy", /no longer rebuilds Codex.*update Codex/],
    ["policy set manual", /no longer rebuilds Codex.*update Codex/],
    ["hook install", /cxstatusline install/],
    ["hook uninstall", /`cxstatusline revert`/],
    ["install --compile", /Run `cxstatusline install`/],
    ["install -y --compile", /Run `cxstatusline install`/],
    ["install --codex-version 0.180.0", /version of Codex.*cxstatusline install/],
    ["install --codex-version=0.180.0", /version of Codex.*cxstatusline install/],
    ["update --codex-version 0.180.0", /version of Codex.*cxstatusline install/],
    ["update --codex-version=0.180.0", /version of Codex.*cxstatusline install/],
    ["update --compile", /`cxstatusline update`.*update Codex/],
    ["update --force", /`cxstatusline update`.*update Codex/],
    ["update -y", /`cxstatusline update`.*update Codex/],
    ["update --yes", /`cxstatusline update`.*update Codex/],
  ];

  test.each(removed)("%s was removed, and says what to use", (line, instead) => {
    const message = removedCommand(line.split(" "))!;
    expect(message).toContain("was removed in 0.27.0");
    expect(message).toMatch(instead);
  });

  test("names what was typed", () => {
    expect(removedCommand(["update", "--check", "--force"])).toStartWith("`cxstatusline update --force` ");
    expect(removedCommand(["hook", "install"])).toStartWith("`cxstatusline hook install` ");
  });

  const kept = [
    "", "install", "install -y", "install --yes", "update", "update --check", "upgrade", "upgrade --compile",
    "hook", "hook acquire", "doctor", "revert", "render",
  ];

  test.each(kept)("'%s' is not a removed command", (line) => {
    expect(removedCommand(line.split(" ").filter(Boolean))).toBeNull();
  });
});
