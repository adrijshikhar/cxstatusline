/**
 * A published, patched installation of cxstatusline moved to the user's own Codex. Run with
 * `bun run test:move-over`, which builds the bundle first. See README.md in this folder.
 */
import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { daemonCopies } from "../../src/legacy/daemon-copy";
import { hasPatchedSetup } from "../../src/legacy/patched-setup";
import { resolvePaths } from "../../src/paths";
import { layout, widgets, writeSettings } from "./footer-setup";
import { type Home, runCodex, type RunResult, type Step } from "./harness";
import {
  cli, copy, cx, installOld, launcher, MARK, OLD_CODEX, PATCHED, patchedMachine, replacePackage, sh, standalone, theirs,
} from "./patched-machine";

const TIMEOUT = 180_000;
const MOVED = "cxstatusline no longer needs a patched Codex";

async function withMachine(body: (home: Home) => Promise<void>, options: { short?: boolean; keepOld?: boolean } = {}): Promise<void> {
  const home = await copy(options);
  try {
    if (!options.keepOld) await replacePackage(home, "branch");
    await body(home);
  } finally {
    await home.remove();
  }
}

function codex(home: Home, steps: readonly Step[], daemon = false): Promise<RunResult> {
  return runCodex({
    codex: launcher(home), home, daemon, keepConfig: true, columns: 100, rows: 30,
    args: ["--dangerously-bypass-hook-trust"], env: { PATH: home.env.PATH! }, steps,
  });
}

const MESSAGE: readonly Step[] = [
  { send: "hello there" },
  { waitFor: "› hello there" },
  { pause: 400 },
  { send: "\r" },
  { waitFor: "Mock reply 1" },
  { waitGone: "esc to interrupt" },
];

/** A second footer would be drawn by now. */
const SETTLE: Step = { pause: 1500 };
const done = (home: Home): string =>
  `The footer is on in ${join(home.codexHome, "config.toml")}. Start a new Codex conversation to see it.`;
const footers = (screen: string): number => screen.split(MARK).length - 1;
const patched = (result: RunResult): boolean => result.processes.some((p) => p.includes("/generations/"));

/** Starts `codex` as the user would and holds what it shows against what is expected. */
async function expectCodex(home: Home, expected: { footers: number; patched: boolean }, steps: readonly Step[] = []): Promise<RunResult> {
  const first: Step = expected.footers ? { waitFor: MARK } : { waitFor: "Terra" };
  const result = await codex(home, [first, ...steps, SETTLE]);
  expect(result.failed && `${result.failed}\n${result.screen}`).toBeUndefined();
  expect({ footers: footers(result.screen), patched: patched(result) }, result.screen).toEqual(expected);
  expect(result.leftovers).toEqual([]);
  return result;
}

async function install(home: Home, ...flags: readonly string[]): Promise<string> {
  const { code, out } = await cx(home, "install", ...flags);
  expect(code, out).toBe(0);
  return out;
}

async function version(home: Home): Promise<string> {
  const { code, out } = await sh(home, ["codex", "--version"]);
  expect(code, out).toBe(0);
  return out.trim();
}

const launcherText = (home: Home): string => readFileSync(launcher(home), "latin1").slice(0, 200);
const movedOver = (home: Home): boolean => !hasPatchedSetup(resolvePaths(home.env));
const registered = (home: Home): boolean => readFileSync(join(home.codexHome, "config.toml"), "utf8").includes("[mcp_servers.cxstatusline]");

beforeAll(patchedMachine, 900_000);

describe.skipIf(process.platform !== "darwin" || process.arch !== "arm64")("moving a patched install to stock Codex", () => {
  test.concurrent("shows the patched footer", () => withMachine(async (home) => {
    await expectCodex(home, { footers: 1, patched: true });
  }, { keepOld: true }), TIMEOUT);

  test.concurrent("keeps the patched footer under the new package, and says to move over", () => withMachine(async (home) => {
    const result = await expectCodex(home, { footers: 1, patched: true }, [...MESSAGE, { waitFor: MOVED }]);
    expect(result.screen).toContain(MOVED);
  }), TIMEOUT);

  test.concurrent("moves over, losing nothing of the user's, and revert gives Codex's own footer", () => withMachine(async (home) => {
    const before = theirs(home);
    const out = await install(home, "-y");
    const backups = join(resolvePaths(home.env).stateDir, "backup");
    const [saved] = readdirSync(backups);
    expect(out).toContain(`Your files from before are copied to ${join(backups, saved!)}.`);
    expect(readdirSync(join(backups, saved!)).sort()).toEqual(["config.toml", "hooks.json", "settings.json"]);
    expect(theirs(home)).toEqual(before);
    expect(movedOver(home)).toBe(true);
    expect(await version(home)).toBe(`codex-cli ${PATCHED}`);
    const result = await expectCodex(home, { footers: 1, patched: false }, MESSAGE);
    expect(result.screen).not.toContain(MOVED);

    const reverted = await cx(home, "revert");
    expect(reverted.code, reverted.out).toBe(0);
    expect(theirs(home)).toEqual(before);
    expect(readFileSync(join(home.codexHome, "config.toml"), "utf8")).not.toContain("cxstatusline");
    await expectCodex(home, { footers: 0, patched: false });
    // Back to 0.26.0, with its own `install`.
    await replacePackage(home, "old");
    await installOld(home);
    expect(theirs(home)).toEqual(before);
    await expectCodex(home, { footers: 1, patched: true });
  }), TIMEOUT);

  test.concurrent("draws one footer when the footer is registered and the patched launcher is still there", () => withMachine(async (home) => {
    await install(home, "-y");
    // 0.26.0 installed over the registration.
    await replacePackage(home, "old");
    await installOld(home);
    await expectCodex(home, { footers: 1, patched: true }, MESSAGE);
  }), TIMEOUT);

  test.concurrent("finishes when run again after being killed", () => withMachine(async (home) => {
    const proc = Bun.spawn(["node", cli(home), "install", "-y"], { cwd: home.project, env: home.env, stdout: "ignore", stderr: "ignore", detached: true });
    while (proc.exitCode === null && existsSync(launcher(home)) && launcherText(home).includes("cxstatusline-wrapper")) await Bun.sleep(2);
    if (proc.exitCode === null) process.kill(-proc.pid, "SIGKILL");
    await proc.exited;
    await install(home, "-y");
    expect(movedOver(home)).toBe(true);
  }), TIMEOUT);

  test.concurrent("only says how to update an old Codex without a terminal or -y", () => withMachine(async (home) => {
    await standalone(home, OLD_CODEX);
    const { code, out } = await cx(home, "install");
    expect(code, out).toBe(1);
    expect(out).toContain(" update`, then run `cxstatusline install` again.");
    // Refused before anything was taken away.
    expect(movedOver(home)).toBe(false);
    expect(out).not.toContain("The patched Codex is gone");
    expect(await version(home)).toBe(`codex-cli ${PATCHED}`);
    expect(registered(home)).toBe(false);
  }), TIMEOUT);

  // The real `codex update`: Codex's installer, from the network, into the temporary home.
  test.concurrent("updates an old standalone Codex and moves over to it", () => withMachine(async (home) => {
    await standalone(home, OLD_CODEX);
    const out = await install(home, "-y");
    console.log(out);
    expect(movedOver(home)).toBe(true);
    expect(await version(home)).not.toBe(`codex-cli ${OLD_CODEX}`);
    await expectCodex(home, { footers: 1, patched: false }, MESSAGE);
  }), 400_000);

  test.concurrent("leaves an open session working", () => withMachine(async (home) => {
    let out = "";
    const result = await codex(home, [
      { waitFor: MARK },
      { run: async () => { out = await install(home, "-y"); } },
      ...MESSAGE,
      { waitFor: MARK },
      SETTLE,
    ]);
    expect(result.failed && `${result.failed}\n${result.screen}`).toBeUndefined();
    expect(patched(result)).toBe(true);
    expect(footers(result.screen)).toBe(1);
    expect(out).toContain(done(home));
    expect(movedOver(home)).toBe(true);
  }), TIMEOUT);

  test.concurrent("removes the background server's patched copy, and the footer then has its values", () => withMachine(async (home) => {
    writeSettings(home, layout([[{ type: "custom-text", customText: MARK }, ...widgets("model", "git-branch", "context-bar")]]));
    const paths = resolvePaths(home.env);
    try {
      const started = await sh(home, ["codex", "app-server", "daemon", "start"]);
      expect(started.code, started.out).toBe(0);
      const copies = daemonCopies(paths);
      expect(copies, "the patched Codex left no copy of its own to clean").not.toEqual([]);
      // A server that runs is never stopped unasked, and the way to do it is named.
      const asked = await install(home, "-y");
      expect(asked).toContain("app-server daemon stop`, then `cxstatusline install`");
      expect(daemonCopies(paths)).toEqual(copies);
      await sh(home, ["codex", "app-server", "daemon", "stop"]);
      const out = await install(home, "-y");
      console.log(out);
      expect(out).toContain("removed the copy of the patched Codex");
      expect(copies.filter((dir) => existsSync(dir) && readFileSync(join(dir, "installation.json"), "utf8").includes("cxVersion"))).toEqual([]);
      // Codex installs a server of its own where ours was, the same version and so the same folder name.
      const again = await sh(home, ["codex", "app-server", "daemon", "start"]);
      expect(again.code, again.out).toBe(0);
      expect(again.out).toContain('"appServerVersion":"0.180.0"');
      const result = await codex(home, [{ waitFor: MARK }, ...MESSAGE, { waitFor: "7%" }, SETTLE], true);
      expect(result.failed && `${result.failed}\n${result.screen}`).toBeUndefined();
      for (const value of ["Terra", "⎇ main", "19k/258k (7%)"]) expect(result.screen).toContain(value);
      expect(footers(result.screen)).toBe(1);
      expect(daemonCopies(paths)).toEqual([]);
    } finally {
      await sh(home, ["codex", "app-server", "daemon", "stop"]);
    }
  }, { short: true }), TIMEOUT);
});
