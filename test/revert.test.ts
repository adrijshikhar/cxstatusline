import { daemonCopy } from "./legacy/daemon-copy-fixture";
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { revert } from "../src/commands/revert";
import type { Context } from "../src/context";
import { hasPatchedSetup, isOurLauncher } from "../src/legacy/patched-setup";
import { backup, executable, inProcessMachine, install, machine, OURS, plain, THEIRS, type Machine } from "./native/install-helpers";

/** Every test starts newly written programs, and macOS takes over 100 ms for the first start of each. */
setDefaultTimeout(60_000);

const context = (m: Machine): Context => ({
  env: m.env, paths: m.paths, run: m.deps.run, now: () => new Date(), say: () => {},
});
const run = (m: Machine) => revert(context(m));

const NOTHING = "Nothing to undo: cxstatusline is not installed.";
const AGAIN = "Run `cxstatusline revert` again after that.";

/** Only install setup can use in-process requests. Revert always starts its own Codex. */
async function installed(m = inProcessMachine()): Promise<Machine> {
  mkdirSync(m.paths.configDir, { recursive: true });
  writeFileSync(m.paths.settingsFile, "{}");
  m.userWrites({ model: "kept", tui: { status_line_provider: THEIRS } });
  const code = await install(m, {}, true);
  const reason = [...m.spawnErrors, ...plain(m.said)].join(" ").replaceAll(m.codex, "codex").replaceAll(m.root, "<test-home>");
  expect(code, reason).toBe(0);
  return m;
}

const removedServer = (m: Machine) => `removed the cxstatusline MCP server from ${m.configFile}`;
const MOVED_BACK = ["Your own Codex is back.", "Codex may ask once to review your other hooks; this is expected."];
const keptSettings = (m: Machine) => `Your cxstatusline settings are kept in ${m.paths.settingsFile}.`;

describe("revert: the registration", () => {
  test("puts back the previous provider, removes our server and native.json", async () => {
    const m = await installed(machine());
    const result = await run(m);
    expect(result).toEqual({
      code: 0,
      actions: [removedServer(m), "put back the status line provider other/footer", `removed ${m.paths.nativeStateFile}`, keptSettings(m)],
    });
    expect(m.config()).toEqual({ model: "kept", mcp_servers: {}, tui: { status_line_provider: THEIRS } });
    expect(existsSync(m.paths.nativeStateFile)).toBe(false);
    expect(readFileSync(m.paths.settingsFile, "utf8")).toBe("{}");
  });

  test("gives each Codex home its own selection back, though they share the state folder", async () => {
    const second = { server: "second", tool: "footer" };
    const a = await installed();
    const b = machine({ env: { XDG_STATE_HOME: a.env.XDG_STATE_HOME } });
    b.userWrites({ tui: { status_line_provider: second } });
    expect(await install(b, {}, true)).toBe(0);
    expect((await run(a)).code).toBe(0);
    expect(a.config().tui.status_line_provider).toEqual(THEIRS);
    expect((await run(b)).code).toBe(0);
    expect(b.config().tui.status_line_provider).toEqual(second);
  });

  /** As 0.27.0 left it: what was selected before is in the one native.json of the state folder. */
  async function installedBy0270(): Promise<{ m: Machine; old: string }> {
    const m = await installed();
    const old = join(m.paths.stateDir, "native.json");
    renameSync(m.paths.nativeStateFile, old);
    return { m, old };
  }

  test("reads and removes the native.json of an install by 0.27.0", async () => {
    const { m, old } = await installedBy0270();
    expect((await run(m)).actions).toContain(`removed ${old}`);
    expect(m.config().tui.status_line_provider).toEqual(THEIRS);
    expect(existsSync(old)).toBe(false);
  });

  test("keeps what 0.27.0 recorded when installed again, in the home's own file", async () => {
    const { m, old } = await installedBy0270();
    const before = readFileSync(old, "utf8");
    expect(await install(m)).toBe(0);
    expect(readFileSync(old, "utf8")).toBe(before);
    expect((await run(m)).code).toBe(0);
    expect(m.config().tui.status_line_provider).toEqual(THEIRS);
    expect(readFileSync(old, "utf8")).toBe(before);
  });

  test("leaves the native.json of another home where nothing of ours is set", async () => {
    const m = machine();
    mkdirSync(m.paths.stateDir, { recursive: true });
    const old = join(m.paths.stateDir, "native.json");
    writeFileSync(old, '{"version":1,"previous":"default"}');
    expect(await run(m)).toEqual({ code: 0, actions: [NOTHING] });
    expect(existsSync(old)).toBe(true);
  });

  test("copies the user's files first, and nothing when there is nothing to undo", async () => {
    const m = await installed();
    m.userWrites({ ...m.config(), model: "changed since" });
    const before = readFileSync(m.configFile, "utf8");
    const said: string[] = [];
    await revert({ ...context(m), say: (line) => said.push(line) });
    expect(backup(m.paths)!["config.toml"]).toBe(before);
    const copies = () => readdirSync(join(m.paths.stateDir, "backup")).sort();
    expect(said).toEqual([`Your files from before are copied to ${join(m.paths.stateDir, "backup", copies().at(-1)!)}.`]);
    const count = copies().length;
    expect((await run(m)).actions[0]).toBe(NOTHING);
    expect(copies()).toHaveLength(count);
  });

  test.each([
    [{ server: "later", tool: "footer" }, "kept the status line provider later/footer, which you chose after installing cxstatusline"],
    ["default", "kept Codex's own status line, which you chose after installing cxstatusline"],
  ])("keeps %j, chosen after installing", async (later, line) => {
    const m = await installed();
    m.userWrites({ ...m.config(), tui: { status_line_provider: later } });
    const result = await run(m);
    expect(result.code).toBe(0);
    expect(result.actions).toContain(line);
    expect(m.config().tui.status_line_provider).toEqual(later);
  });

  test.each([
    ['{"version":1,"previous":"default"}', "put back Codex's own status line", "default"],
    ['{"version":1,"previous":null}', "removed the status line selection: none was set before cxstatusline", undefined],
    ["{", "removed the status line selection: what was set before cxstatusline is not recorded", undefined],
  ])("with native.json %s", async (stored, line, selected) => {
    const m = await installed();
    writeFileSync(m.paths.nativeStateFile, stored);
    const result = await run(m);
    expect(result.code).toBe(0);
    expect(result.actions).toContain(line);
    expect(m.config().tui.status_line_provider).toEqual(selected as never);
    expect(existsSync(m.paths.nativeStateFile)).toBe(false);
  });

  test("removes a server that is there without the selection, and without native.json", async () => {
    const m = await installed();
    rmSync(m.paths.nativeStateFile);
    m.userWrites({ mcp_servers: m.config().mcp_servers });
    const result = await run(m);
    expect(result).toEqual({ code: 0, actions: [removedServer(m), keptSettings(m)] });
    expect(m.config()).toEqual({ mcp_servers: {} });
  });

  test("removes a native.json that is all there is", async () => {
    const m = machine({ codex: null });
    mkdirSync(m.paths.stateDir, { recursive: true });
    writeFileSync(m.paths.nativeStateFile, "{");
    // No settings.json here, so there is none to say anything about.
    expect(await run(m)).toEqual({ code: 0, actions: [`removed ${m.paths.nativeStateFile}`] });
  });

  test("works with a Codex older than the footer needs", async () => {
    const m = await installed();
    m.change({ version: "0.150.0" });
    expect((await run(m)).code).toBe(0);
    expect(m.config().tui.status_line_provider).toEqual(THEIRS);
  });

  test("says nothing is installed, starts no Codex and creates nothing", async () => {
    const m = machine();
    // A project of that name is not an installation.
    mkdirSync(m.paths.codexHome, { recursive: true });
    writeFileSync(m.configFile, '[projects."/src/cxstatusline"]\ntrust_level = "trusted"\n');
    expect(await run(m)).toEqual({ code: 0, actions: [NOTHING] });
    expect(m.ran).toEqual([]);
    expect(existsSync(m.paths.stateDir)).toBe(false);
    expect(existsSync(m.paths.settingsFile)).toBe(false);
  });

  const byHand = (m: Machine, reason: string, selection: string) => [
    `could not take cxstatusline out of Codex's configuration: ${reason}`,
    `By hand, in ${m.configFile}: delete \`mcp_servers.cxstatusline\` if it is there, and if \`tui.status_line_provider\` names cxstatusline, ${selection}.`,
    AGAIN,
  ];

  test.each([
    [JSON.stringify(THEIRS), 'set it to { server = "other", tool = "footer" }'],
    ['"default"', 'set it to "default"'],
    ["null", "delete it"],
  ])("names what to change by hand, previous %s, when Codex cannot be started", async (previous, selection) => {
    const m = await installed();
    writeFileSync(m.paths.nativeStateFile, `{"version":1,"previous":${previous}}`);
    const bytes = readFileSync(m.configFile, "utf8");
    executable(m.codex, "#!/bin/sh\n[ \"$1\" = --version ] && echo codex-cli 0.180.0 && exit 0\necho broken >&2\nexit 3\n");
    const result = await run(m);
    expect(plain(result.actions)).toEqual([...byHand(m, "codex app-server exited (3): broken", selection), keptSettings(m)]);
    expect(result.code).toBe(1);
    expect(readFileSync(m.configFile, "utf8")).toBe(bytes);
    expect(existsSync(m.paths.nativeStateFile)).toBe(true);
  });

  test("says there is no Codex, without sending the user to install", async () => {
    const m = machine({ codex: null });
    m.userWrites({ tui: { status_line_provider: OURS } });
    const result = await run(m);
    expect(result.code).toBe(1);
    expect(result.actions[0]).toStartWith("could not take cxstatusline out of Codex's configuration: no upstream Codex found");
    expect(result.actions.join("\n")).not.toContain("cxstatusline install");
  });

  test("reports by hand when Codex will not make the change", async () => {
    const m = await installed();
    m.change({ unloadable: true });
    const bytes = readFileSync(m.configFile, "utf8");
    const result = await run(m);
    expect(result.code).toBe(1);
    expect(result.actions[0]).toStartWith("could not take cxstatusline out of Codex's configuration: ");
    expect(plain(result.actions)[0]).toEndWith("Your Codex settings are as they were.");
    expect(readFileSync(m.configFile, "utf8")).toBe(bytes);
  });
});

describe("revert: the patched build", () => {
  test("takes the footer out and has 0.26.0 put stock Codex back", async () => {
    const m = machine({ patched: true, state: { version: "0.150.0" } });
    const result = await run(m);
    expect(result).toEqual({ code: 0, actions: MOVED_BACK });
    expect(readlinkSync(m.paths.wrapperPath)).toBe(m.codex);
    expect(hasPatchedSetup(m.paths)).toBe(false);
    expect(m.cwds).toEqual([m.paths.home]);
    expect(await run(m)).toEqual({ code: 0, actions: [NOTHING] });
  });

  test("undoes the registration first", async () => {
    const m = await installed(machine());
    const patched = machine({ patched: true });
    patched.userWrites(m.config());
    const result = await run(patched);
    expect(result.code).toBe(0);
    expect(result.actions.indexOf(removedServer(patched))).toBe(0);
    expect(result.actions).toContain(MOVED_BACK[0]!);
  });

  test("still restores when Codex cannot change the configuration", async () => {
    const m = machine({ patched: true });
    m.userWrites({ tui: { status_line_provider: OURS } });
    executable(m.codex, "#!/bin/sh\n[ \"$1\" = --version ] && echo codex-cli 0.150.0 && exit 0\nexit 3\n");
    const result = await run(m);
    expect(result.code).toBe(1);
    expect(result.actions[1]).toContain("delete `mcp_servers.cxstatusline`");
    expect(hasPatchedSetup(m.paths)).toBe(false);
  });

  test("goes no further after Ctrl-C", async () => {
    const m = machine({ patched: true, state: { interrupt: true } });
    m.userWrites({ tui: { status_line_provider: OURS } });
    const result = await run(m);
    expect(result.code).toBe(1);
    expect(result.actions[0]).toContain("interrupted by SIGINT");
    expect(isOurLauncher(m.paths.wrapperPath)).toBe(true);
  });

  test("does not claim a Codex that is not there", async () => {
    const m = machine({ patched: true });
    const real = context(m);
    const { code, actions } = await revert({ ...real, run: (cmd, args, opts) => {
      const result = real.run(cmd, args, opts);
      if (cmd === "npx") rmSync(m.codex);
      return result;
    } });
    expect({ code, actions }).toEqual({
      code: 0,
      actions: ["The patched Codex is gone, but no working Codex of your own was found. Install Codex.", MOVED_BACK[1]!],
    });
  });

  test("says why when npx gives no answer, and does not let engine-strict stop it", async () => {
    const m = machine({ patched: true });
    const real = context(m);
    let env: NodeJS.ProcessEnv | undefined;
    const { code, actions } = await revert({ ...real, run: (cmd, args, opts) => {
      if (cmd !== "npx") return real.run(cmd, args, opts);
      env = opts?.env;
      return { status: null, stdout: "", stderr: "" };
    } });
    expect(code).toBe(1);
    expect(actions[0]).toStartWith("`npx` could not be started or took longer than two minutes.\nThat did not finish. Run `cd ~ && ");
    expect(env?.npm_config_engine_strict).toBe("false");
  });

  test("says what to run when 0.26.0 fails", async () => {
    const m = machine({ patched: true, oldRevertFails: true });
    const { code, actions } = await run(m);
    const [name] = readdirSync(join(m.paths.stateDir, "backup"));
    expect({ code, actions }).toEqual({
      code: 1,
      actions: [`no network\nThat did not finish. Run \`cd ~ && npx --yes cxstatusline@0.26.0 revert\` yourself, then \`cxstatusline revert\` again. Your files from before are in ${join(m.paths.stateDir, "backup", name!)}.`],
    });
    expect(isOurLauncher(m.paths.wrapperPath)).toBe(true);
  });

  // The process list is faked through `ps`, which Linux does not use.
  test.skipIf(process.platform === "linux")("removes the background server's patched copy, or says how while it runs", async () => {
    const m = machine({ patched: true });
    const copy = daemonCopy(m.paths);
    const real = context(m);
    m.change({ daemon: true });
    const running = await revert({ ...real, run: (cmd, args, opts) =>
      cmd === "ps" ? { status: 0, stdout: `71 ${copy.release}/bin/codex\n`, stderr: "" } : real.run(cmd, args, opts) });
    expect(running.code).toBe(1);
    expect(running.actions.join("\n")).toContain(`then \`rm -rf ${copy.current} ${copy.release}\``);
    expect(existsSync(copy.release)).toBe(true);
    m.change({ daemon: false });
    expect((await run(m)).code).toBe(0);
    expect(existsSync(copy.release)).toBe(false);
  });
});
