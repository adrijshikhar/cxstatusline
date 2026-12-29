import { daemonCopy } from "../legacy/daemon-copy-fixture";
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Env } from "../../src/env";
import { openCodex } from "../../src/native/codex-client";
import { isOurLauncher, hasPatchedSetup } from "../../src/legacy/patched-setup";
import type { InstallDeps } from "../../src/commands/install";
import { backup, done, executable, expectStops, expectUntouched, inProcessMachine, install, machine, OURS, THEIRS, type Machine, type Options } from "./install-helpers";

describe("install: Codex", () => {
  test("stops when there is none", async () => {
    await expectStops(machine({ codex: null }), "cxstatusline needs Codex 0.178.0 or later: no upstream Codex found (nothing named codex on PATH outside ~/.local/bin, and the launcher there is not a symlink). Install Codex, then run `cxstatusline install` again.");
  });

  test.each(["0.177.9", "0.178.0-alpha.1"])("stops at Codex %s, naming the full update command", async (version) => {
    const m = machine({ state: { version } });
    await expectStops(m, `Codex ${version} at ${m.codex} is older than 0.178.0. Update it with \`${m.codex} update\`, then run \`cxstatusline install\` again.`);
  });

  test("quotes a path the shell would split", async () => {
    const m = machine({ state: { version: "0.1.0" }, codex: "a b/codex", env: {} });
    await expectStops(m, `Codex 0.1.0 at ${m.codex} is older than 0.178.0. Update it with \`'${m.codex}' update\`, then run \`cxstatusline install\` again.`, {
      env: { ...m.env, PATH: dirname(m.codex) },
    });
  });

  test("replacing a fake Codex leaves the other machine's executable intact", () => {
    const a = machine();
    const b = machine();
    const original = readFileSync(b.codex, "utf8");
    expect(statSync(a.codex).ino).toBe(statSync(b.codex).ino);
    executable(a.codex, "#!/bin/sh\nexit 1\n");
    expect(readFileSync(b.codex, "utf8")).toBe(original);
  });

  test("stops when it gives no version", async () => {
    const m = machine();
    executable(m.codex, "#!/bin/sh\nexit 1\n");
    await expectStops(m, `\`${m.codex} --version\` gave no version. Reinstall Codex, then run \`cxstatusline install\` again.`);
  });

  test("accepts stock Codex as a real file at ~/.local/bin/codex", async () => {
    const m = machine({ codex: ".local/bin/codex" });
    expect(await install(m)).toBe(0);
    expect(m.said.at(-1)).toBe(done(m));
  });

  test("uses the Codex on PATH when ~/.local/bin/codex links to nothing", async () => {
    const m = machine();
    mkdirSync(m.paths.binDir, { recursive: true });
    symlinkSync(join(m.root, "gone"), m.paths.wrapperPath);
    expect(await install(m)).toBe(0);
    expect(m.said).toEqual([done(m)]);
  });

  test("copies the user's files, privately, before the first change and only then", async () => {
    const m = inProcessMachine();
    const mine = m.userWrites({ model: "kept" });
    writeFileSync(m.paths.hooksFile, "{}");
    mkdirSync(m.paths.configDir, { recursive: true });
    writeFileSync(m.paths.settingsFile, "{}");
    expect(await install(m)).toBe(0);
    expect(backup(m.paths)).toEqual({ "config.toml": mine, "hooks.json": "{}", "settings.json": "{}" });
    const [name] = readdirSync(join(m.paths.stateDir, "backup"));
    const dir = join(m.paths.stateDir, "backup", name!);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(join(dir, "config.toml")).mode & 0o777).toBe(0o600);
    expect(m.said).toEqual([`Your files from before are copied to ${dir}.`, done(m)]);
    expect(await install(m)).toBe(0);
    expect(readdirSync(join(m.paths.stateDir, "backup"))).toHaveLength(1);
  });

  test("names the copy when a change fails", async () => {
    const m = machine({ state: { status: [] } });
    m.userWrites({ model: "kept" });
    expect(await install(m)).toBe(1);
    const [name] = readdirSync(join(m.paths.stateDir, "backup"));
    expect(m.said.at(-1)).toEndWith(`Your files from before are in ${join(m.paths.stateDir, "backup", name!)}.`);
  });

  test("says why when Codex's app-server does not start", async () => {
    const m = machine();
    executable(m.codex, "#!/bin/sh\n[ \"$1\" = --version ] && echo codex-cli 0.180.0 && exit 0\necho broken >&2\nexit 3\n");
    await expectStops(m, `cxstatusline install could not work with the Codex at ${m.codex}: codex app-server exited (3): broken. Nothing was changed. Check that this Codex starts and can read its configuration, then run \`cxstatusline install\` again.`);
  });

  test("does not claim nothing changed once it has started writing", async () => {
    const m = machine();
    mkdirSync(m.paths.nativeStateFile, { recursive: true });
    expect(await install(m)).toBe(1);
    expect(m.said).toHaveLength(1);
    expect(m.said[0]).toStartWith(`cxstatusline install could not finish with the Codex at ${m.codex}: EISDIR`);
    expect(m.said[0]).toEndWith("Run `cxstatusline doctor` to see what is set, then run `cxstatusline install` again.");
    expect(m.said[0]).not.toContain("Nothing was changed");
  });

  test("says which config.toml cannot be read", async () => {
    const m = machine();
    mkdirSync(m.configFile, { recursive: true }); // reading a folder fails for root as well
    expect(await install(m)).toBe(1);
    expect(m.said).toHaveLength(1);
    expect(m.said[0]).toStartWith(`cxstatusline cannot read ${m.configFile}: EISDIR`);
    expect(m.said[0]).toEndWith("Nothing was changed. Make the file readable, then run `cxstatusline install` again.");
  });
});

describe("install: refusals", () => {
  test.each(["/.npm/_npx/1a2b/node_modules/cxstatusline/dist/cxstatusline.js", "/tmp/bunx-501-cxstatusline/dist/cxstatusline.js",
    "/home/u/.cache/pnpm/dlx/37e0/my5o/node_modules/.pnpm/cxstatusline@0.27.0/node_modules/cxstatusline/dist/cxstatusline.js",
    "/tmp/xfs-344c45ed/dlx-50557/node_modules/cxstatusline/dist/cxstatusline.js",
    "/tmp/xfs-344c45ed/dlx-50557/.yarn/cache/cxstatusline-npm-0.27.0-ab.zip/node_modules/cxstatusline/dist/cxstatusline.js"])(
    "stops for a temporary copy at %s", async (script) => {
      await expectStops(machine(), "This cxstatusline runs from a temporary folder that can be deleted at any time. Run `npm install -g cxstatusline`, then `cxstatusline install`.", { script });
    });

  test.each(["{", JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: "true" }] }] } })])(
    "takes %s in hooks.json for no patched setup", async (hooks) => {
      const m = machine();
      mkdirSync(m.paths.codexHome, { recursive: true });
      writeFileSync(m.paths.hooksFile, hooks);
      expect(await install(m)).toBe(0);
    });
});

describe("install: the provider check", () => {
  const failed = (reason: string) =>
    `The cxstatusline footer provider does not work: ${reason}. Nothing was changed. Run \`cxstatusline doctor\`, then \`cxstatusline install\` again.`;
  const alive = (pid: number): boolean => {
    try { process.kill(pid, 0); return true; } catch { return false; }
  };

  test.each([
    ["no-tools", "it did not list the footer tool"],
    ["no-footer", "it did not give a footer"],
    ["failed-footer", "it could not draw a footer"],
  ])("stops when the provider is %s", async (mode, reason) => {
    const m = machine({ env: { CXSTATUSLINE_FAKE_PROVIDER: mode } });
    expect(await install(m)).toBe(1);
    expect(m.said[0]).toStartWith(`The cxstatusline footer provider does not work: ${reason}`);
    expect(m.said[0]).toEndWith("Nothing was changed. Run `cxstatusline doctor`, then `cxstatusline install` again.");
    expectUntouched(m);
  });

  test("says what a provider that exits printed", async () => {
    const m = machine({ env: { CXSTATUSLINE_FAKE_PROVIDER: "exits" } });
    await expectStops(m, failed("it exited: Cannot find module 'ink'"));
  });

  test("gives up on a silent provider and ends it", async () => {
    const m = machine({ env: { CXSTATUSLINE_FAKE_PROVIDER: "silent" } });
    const log = join(m.root, "provider.json");
    const env = { ...m.env, CXSTATUSLINE_FAKE_LOG: log };
    await expectStops(m, failed("it did not answer in 500 ms"), { env, providerTimeoutMs: 500 });
    expect(alive(JSON.parse(readFileSync(log, "utf8")).pid)).toBe(false);
  });

  test("lets the provider leave by closing its input, so that it can stop what it started", async () => {
    const m = machine();
    const log = join(m.root, "provider.json");
    expect(await install(m, { env: { ...m.env, CXSTATUSLINE_FAKE_LOG: log } })).toBe(0);
    expect(existsSync(`${log}.closed`)).toBe(true);
  });

  test("starts what will be registered, in the environment Codex would give it", async () => {
    const m = machine();
    const log = join(m.root, "provider.json");
    const env: Env = { ...m.env, CXSTATUSLINE_FAKE_LOG: log, GH_TOKEN: "token", UNRELATED: "no" };
    expect(await install(m, { env })).toBe(0);
    const started = JSON.parse(readFileSync(log, "utf8"));
    expect(started.argv).toEqual(["provider"]);
    expect(started.env).toMatchObject({ HOME: env.HOME, PATH: env.PATH, CODEX_HOME: env.CODEX_HOME, GH_TOKEN: "token" });
    expect(started.env.UNRELATED).toBeUndefined();
    expect(started.env.XDG_STATE_HOME).toBeUndefined();
    expect(alive(started.pid)).toBe(false);
  });
});


describe("install: from the patched build", () => {
  const patched = (options: Options = {}) => machine({ ...options, patched: true });
  const OLD_REVERT = "npx --yes cxstatusline@0.26.0 revert";
  const MOVING = `cxstatusline no longer needs a patched Codex. Putting your own Codex back with \`${OLD_REVERT}\`; this can take a minute.`;
  const HOOKS = "Codex may ask once to review your other hooks; this is expected.";
  const BACK = "The patched Codex is gone, and the footer is off until `cxstatusline install` succeeds.";
  const reverts = (m: Machine) => m.ran.filter((command) => command === OLD_REVERT);
  const copied = (m: Machine) => `Your files from before are copied to ${join(m.paths.stateDir, "backup", readdirSync(join(m.paths.stateDir, "backup"))[0]!)}.`;

  function expectStillPatched(m: Machine): void {
    expectUntouched(m);
    expect(reverts(m)).toEqual([]);
    expect(backup(m.paths)).toBeNull();
    expect(isOurLauncher(m.paths.wrapperPath)).toBe(true);
  }

  test("shares the generation script but keeps the wrapper and stock target private", () => {
    const a = patched();
    const b = patched({ codex: "a b/codex" });
    const bin = (m: Machine, name: string) => join(m.paths.currentGeneration, "bin", name);
    expect(statSync(bin(a, "codex")).ino).toBe(statSync(bin(b, "codex")).ino);
    expect(statSync(a.paths.wrapperPath).ino).not.toBe(statSync(b.paths.wrapperPath).ino);
    expect(readlinkSync(bin(a, "stock"))).toBe(a.codex);
    expect(readlinkSync(bin(b, "stock"))).toBe(b.codex);
  });

  test("copies the files, has 0.26.0 undo it from the home folder, then registers", async () => {
    const m = patched();
    const mine = m.userWrites({ model: "kept" });
    const hooks = readFileSync(m.paths.hooksFile, "utf8");
    expect(await install(m)).toBe(0);
    expect(m.said).toEqual([copied(m), MOVING, HOOKS, done(m)]);
    expect(m.cwds).toEqual([m.paths.home]);
    expect(backup(m.paths)).toEqual({ "config.toml": mine, "hooks.json": hooks });
    expect(readlinkSync(m.paths.wrapperPath)).toBe(m.codex);
    expect(hasPatchedSetup(m.paths)).toBe(false);
    expect(m.config().tui.status_line_provider).toEqual(OURS);
  });

  test("stops with what it said and the command to run when 0.26.0 fails", async () => {
    const m = patched({ oldRevertFails: true });
    expect(await install(m)).toBe(1);
    expect(m.said).toHaveLength(3);
    expect(m.said[2]).toStartWith(`no network\nThat did not finish. Run \`cd ~ && ${OLD_REVERT}\` yourself, then \`cxstatusline install\` again. Your files from before are in `);
    expectUntouched(m);
  });

  test.each([
    ["the footer provider does not work", { env: { CXSTATUSLINE_FAKE_PROVIDER: "no-tools" } }, ""],
    ["config.toml has an inline table", {}, "tui = { animations = false }\n"],
  ])("leaves the patched build when %s", async (_, options: Options, config) => {
    const m = patched(options);
    if (config) {
      mkdirSync(m.paths.codexHome, { recursive: true });
      writeFileSync(m.configFile, config);
    }
    expect(await install(m)).toBe(1);
    expectStillPatched(m);
  });

  test("asks before moving and keeps the patched build on no", async () => {
    const kept = patched({ state: { config: { tui: { status_line_provider: THEIRS } } } });
    expect(await install(kept)).toBe(0);
    expect(kept.said).toEqual(["Installation cancelled. Nothing was changed."]);
    expect(kept.asked).toHaveLength(1);
    expectStillPatched(kept);
  });

  test("asks only once before replacing another footer on yes", async () => {
    const replaced = patched({ state: { config: { tui: { status_line_provider: THEIRS } } }, answer: true });
    expect(await install(replaced)).toBe(0);
    expect(replaced.asked).toHaveLength(1);
    expect(replaced.config().tui.status_line_provider).toEqual(OURS);
  });

  const old = { version: "0.154.0", update: { version: "0.180.0" } };
  // Our launcher has taken the place of the link Codex's own installer makes, so there it is only recorded.
  const places = [["recorded by 0.26.0", "stock/codex"], ["on PATH", "usr-bin/codex"]] as const;

  test.each(places)("offers to update the user's own old Codex, %s, once it is back", async (_, codex) => {
    const m = patched({ codex, state: old, answer: true });
    expect(await install(m)).toBe(0);
    expect(m.asked).toHaveLength(1);
    expect(m.ran.indexOf(OLD_REVERT)).toBeLessThan(m.ran.findIndex((c) => c.endsWith(" update")));
    expect(m.said.at(-1)).toBe(done(m));
  });

  test.each(places.flatMap((place) => [[...place, "is declined", true], [...place, "cannot be asked about", false]] as const))("leaves the patched build when the Codex %s (%s) is old and that update %s", async (_, codex, __, isTTY) => {
    const m = patched({ codex, state: old });
    if (codex.startsWith("usr-bin")) rmSync(join(m.paths.stateDir, "state.json"));
    expect(await install(m, { isTTY })).toBe(1);
    expect(m.asked).toHaveLength(isTTY ? 1 : 0);
    expect(m.said.at(-1)).toContain("is older than 0.178.0. Update it with ");
    expectStillPatched(m);
  });

  test("removes the background server's patched copy after the move", async () => {
    const m = patched();
    const copy = daemonCopy(m.paths);
    expect(await install(m)).toBe(0);
    expect(existsSync(copy.release)).toBe(false);
    expect(m.asked).toEqual([]);
  });

  // The process list is faked through `ps`, which Linux does not use.
  test.skipIf(process.platform === "linux").each([false, true])("asks before stopping a server that runs from the copy, and leaves it on no (-y: %p)", async (yes) => {
    const m = patched();
    const copy = daemonCopy(m.paths);
    m.change({ daemon: true });
    const run: InstallDeps["run"] = (cmd, args, opts) =>
      cmd === "ps" ? { status: 0, stdout: `71 ${copy.release}/bin/codex\n`, stderr: "" } : m.deps.run(cmd, args, opts);
    expect(await install(m, { run }, yes)).toBe(0);
    expect(m.asked).toEqual([
      "Codex's background server still runs from the old patched Codex, and the footer would be mostly empty with it. Stop it now? This can interrupt running work.",
    ]);
    expect(m.said.join("\n")).toContain(`then \`rm -rf ${copy.current} ${copy.release}\``);
    expect(existsSync(copy.release)).toBe(true);
    expect(m.ran.some((c) => c.includes("daemon stop"))).toBe(false);
  });
});
