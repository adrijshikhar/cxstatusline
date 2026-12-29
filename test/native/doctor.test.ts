import { daemonCopy } from "../legacy/daemon-copy-fixture";
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { doctor, type Check, type DoctorDeps } from "../../src/commands/doctor";
import type { Env, Runner } from "../../src/env";
import { hookEntry } from "../legacy/patched-build";
import { openCodex } from "../../src/native/codex-client";
import { resolvePaths } from "../../src/paths";
import { CURRENT_VERSION } from "../../src/types/Settings";
import { WRAPPER_MARKER_V2 } from "../../src/legacy/patched-setup";
import { tmpEnv } from "../helpers";
import { linkFakeCodex } from "./fake-launcher";

setDefaultTimeout(30_000);

const FAKE_CODEX = resolve(import.meta.dir, "../fixtures/fake-codex.mjs");
const SERVER = resolve(import.meta.dir, "../../src/native/server");
const CLI = resolve(import.meta.dir, "../../src/cli.ts");
const OURS = { server: "cxstatusline", tool: "statusline" };

/** The real server with a fixed footer; FAKE_MODE picks a way to fail. */
const PROVIDER = `
import { writeFileSync } from "node:fs";
import { serve } from ${JSON.stringify(SERVER)};
const { FAKE_MODE: mode, FAKE_LOG: log } = process.env;
if (log) writeFileSync(log, JSON.stringify({ pid: process.pid, argv: process.argv.slice(2), env: process.env }));
if (mode === "chatter") console.log("Debugger listening");
if (mode === "exits") { console.error("Cannot find module 'ink'"); process.exit(1); }
else if (mode === "silent") setInterval(() => {}, 1000);
else await serve({
  input: process.stdin, output: process.stdout, version: "test",
  render: () => { if (mode === "failed-footer") throw new Error("boom"); return "footer"; },
});
`;

let roots: string[] = [];
afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots = [];
});

function write(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function program(file: string, body: string): void {
  rmSync(file, { force: true });
  write(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

const runWith = (env: Env): Runner => (cmd, args) => {
  const r = spawnSync(cmd, [...args], { env: env as NodeJS.ProcessEnv, encoding: "utf8" });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
};

interface Machine {
  /** Fake Codex state; `server` changes our registered entry, null leaves it out. */
  readonly codex?: Record<string, unknown>;
  readonly server?: Record<string, unknown> | null;
  readonly selection?: unknown;
}

/** A machine where `install` succeeded, then changed as asked. */
function machine(options: Machine = {}) {
  const { env: base, root: made } = tmpEnv();
  roots.push(made);
  const root = realpathSync(made);
  const state = join(root, "fake-codex.json");
  const env: Env = { ...base, FAKE_CODEX_STATE: state };
  const paths = resolvePaths(env);
  const codex = join(env.PATH!, "codex");
  linkFakeCodex(codex);
  const script = join(root, "cxstatusline.ts");
  write(script, PROVIDER);
  const entry = options.server === null ? null : { command: process.execPath, args: [script, "provider"], ...options.server };
  write(state, JSON.stringify({
    config: {
      ...(entry ? { mcp_servers: { cxstatusline: entry } } : {}),
      tui: { status_line_provider: options.selection === undefined ? OURS : options.selection },
    },
    ...options.codex,
  }));
  const deps: DoctorDeps = { env, paths, run: runWith(env), script, openCodex, now: () => new Date() };
  return { deps, env, root, paths, codex, script, state };
}

const trouble = (checks: readonly Check[]) => checks.filter((c) => c.level !== "ok");
const all = (checks: readonly Check[]) => checks.map((c) => c.text).join("\n");

/** Bun, which runs the fakes, keeps its own cache under HOME. */
const bunsOwn = (name: string): boolean => name === ".cache" || name.startsWith(".cache/bun") || name === ".bun" || name.startsWith(".bun/") || name.startsWith("Library");

/** Every file under `dir`, with what it holds. */
function tree(dir: string): Record<string, string> {
  const names = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) => !bunsOwn(name));
  return Object.fromEntries(names.sort().map((name) => {
    const path = join(dir, name);
    return [name, lstatSync(path).isFile() ? readFileSync(path, "utf8") : "dir"];
  }));
}

const alive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};

describe("doctor", () => {
  test("a working install has nothing to fix and changes nothing", async () => {
    const m = machine();
    const before = tree(m.root);
    const checks = await doctor(m.deps);
    expect(trouble(checks)).toEqual([]);
    expect(all(checks)).toContain(`Codex 0.180.0 at ${m.codex}`);
    expect(all(checks)).toContain(m.script);
    expect(all(checks)).toContain("provider answers");
    expect(all(checks)).toContain(m.paths.settingsFile);
    expect(all(checks)).toContain("command cache: 0 entries");
    expect(tree(m.root)).toEqual(before);
  });

  test("the real provider answers", async () => {
    const m = machine({ server: { args: [CLI, "provider"] } });
    const checks = await doctor({ ...m.deps, script: CLI });
    expect(trouble(checks)).toEqual([]);
  });

  test("no Codex: one bad line, and nothing that needs Codex", async () => {
    const m = machine();
    rmSync(m.codex);
    const checks = await doctor(m.deps);
    expect(trouble(checks)).toHaveLength(1);
    expect(checks[0]).toMatchObject({ level: "bad" });
    expect(checks[0]!.text).toContain("no upstream Codex found");
    expect(checks[0]!.fix).toContain("cxstatusline install");
    expect(all(checks)).not.toContain("registered");
    expect(all(checks)).toContain("command cache");
  });

  test("Codex older than 0.178.0: one bad line with the full path to update", async () => {
    const m = machine({ codex: { version: "0.177.9" }, server: null });
    const checks = await doctor(m.deps);
    expect(trouble(checks)).toHaveLength(1);
    expect(checks[0]).toMatchObject({ level: "bad" });
    expect(checks[0]!.text).toContain("0.177.9");
    expect(checks[0]!.fix).toContain(`\`${m.codex} update\``);
  });

  test("a Codex that cannot be asked gives one bad line with what it said", async () => {
    const m = machine();
    program(m.codex, `[ "$1" = --version ] && { echo codex-cli 0.180.0; exit 0; }\necho 'config.toml: bad key' >&2\nexit 1`);
    const checks = await doctor(m.deps);
    expect(trouble(checks)).toHaveLength(1);
    expect(trouble(checks)[0]!.text).toContain("config.toml: bad key");
    expect(trouble(checks)[0]!.fix).toContain("cxstatusline doctor");
    const backup = join(m.paths.stateDir, "backup");
    mkdirSync(join(backup, "2026-01-01T00-00-00.000Z"), { recursive: true });
    mkdirSync(join(backup, "2026-02-01T00-00-00.000Z"));
    expect(trouble(await doctor(m.deps))[0]!.fix).toEndWith(`Your files from before are in ${join(backup, "2026-02-01T00-00-00.000Z")}.`);
  });

  test("not registered is the first bad line", async () => {
    const checks = await doctor(machine({ server: null, selection: null }).deps);
    expect(trouble(checks)).toEqual([expect.objectContaining({ level: "bad", fix: "Run `cxstatusline install`." })]);
    expect(trouble(checks)[0]!.text).toContain("not registered");
  });

  test("a server switched off is bad", async () => {
    const checks = await doctor(machine({ server: { enabled: false } }).deps);
    expect(trouble(checks)[0]!.text).toContain("switched off");
    expect(trouble(checks)[0]!.fix).toContain("cxstatusline install");
  });

  test("the feature switched off names the setting", async () => {
    const m = machine({ codex: { features: [{ name: "tui_extensions_statusline", enabled: false }] } });
    const checks = await doctor(m.deps);
    expect(trouble(checks)).toHaveLength(1);
    expect(trouble(checks)[0]!.fix).toContain("tui_extensions_statusline = true");
  });

  test("another selected provider is named", async () => {
    const checks = await doctor(machine({ selection: { server: "other", tool: "footer" } }).deps);
    expect(trouble(checks)).toHaveLength(1);
    expect(trouble(checks)[0]!.text).toContain("other/footer");
    expect(trouble(checks)[0]!.fix).toContain("cxstatusline install");
  });

  test("a managed setting that wins over ours is what counts", async () => {
    const checks = await doctor(machine({ codex: { managed: { status_line_provider: "default" } } }).deps);
    expect(trouble(checks)[0]!.text).toContain("its own status line");
  });

  test("a registered Node that is gone is bad, and the provider is not started", async () => {
    const checks = await doctor(machine({ server: { command: "/gone/bin/node" } }).deps);
    expect(trouble(checks)[0]).toMatchObject({ level: "bad", fix: "Run `cxstatusline install`." });
    expect(trouble(checks)[0]!.text).toContain("/gone/bin/node");
    expect(all(checks)).not.toContain("provider");
  });

  test("a registered script that is gone is bad", async () => {
    const checks = await doctor(machine({ server: { args: ["/gone/cxstatusline.js", "provider"] } }).deps);
    expect(trouble(checks)[0]!.level).toBe("bad");
    expect(trouble(checks)[0]!.text).toContain("/gone/cxstatusline.js");
  });

  test("another install's script is a warning, and it is the one started", async () => {
    const m = machine();
    const checks = await doctor({ ...m.deps, script: CLI });
    expect(trouble(checks)).toEqual([expect.objectContaining({ level: "warn" })]);
    expect(trouble(checks)[0]!.text).toContain(m.script);
    expect(trouble(checks)[0]!.fix).toContain("cxstatusline install");
    expect(all(checks)).toContain("provider answers");
  });

  test("starts what Codex would start, with what Codex would give it, and ends it", async () => {
    const m = machine();
    const log = join(m.root, "log.json");
    const entry = { command: process.execPath, args: [m.script, "provider"], env: { FAKE_LOG: log, XDG_CONFIG_HOME: m.env.XDG_CONFIG_HOME, XDG_CACHE_HOME: "/x/cache" }, env_vars: ["GH_TOKEN", { name: "COLORTERM" }] };
    write(m.state, JSON.stringify({ config: { mcp_servers: { cxstatusline: entry }, tui: { status_line_provider: OURS } } }));
    await doctor({ ...m.deps, env: { ...m.env, GH_TOKEN: "t", COLORTERM: "truecolor", SECRET: "s" } });
    const started = JSON.parse(readFileSync(log, "utf8"));
    expect(started.argv).toEqual(["provider"]);
    expect(started.env).toMatchObject({ GH_TOKEN: "t", COLORTERM: "truecolor", HOME: m.env.HOME! });
    expect(started.env.SECRET).toBeUndefined();
    expect(started.env.FAKE_CODEX_STATE).toBeUndefined();
    expect(started.env.XDG_CACHE_HOME).toBe("/x/cache");
    // No settings there, so it draws the default layout and runs none of the user's commands.
    expect(started.env.XDG_CONFIG_HOME).not.toBe(m.env.XDG_CONFIG_HOME);
    expect(typeof started.env.XDG_CONFIG_HOME).toBe("string");
    expect(existsSync(started.env.XDG_CONFIG_HOME)).toBe(false);
    expect(alive(started.pid)).toBe(false);
  });

  test.each([
    ["exits", "Cannot find module 'ink'"],
    ["failed-footer", "could not draw"],
    ["chatter", "printed something that is not a message: Debugger listening"],
    ["silent", "did not answer in 1500 ms"],
  ])("a provider that %s is bad, and is ended", async (mode, said) => {
    const m = machine();
    const log = join(m.root, "log.json");
    write(m.state, JSON.stringify({ config: {
      mcp_servers: { cxstatusline: { command: process.execPath, args: [m.script, "provider"], env: { FAKE_MODE: mode, FAKE_LOG: log } } },
      tui: { status_line_provider: OURS },
    } }));
    const checks = await doctor({ ...m.deps, providerTimeoutMs: 1_500 });
    expect(trouble(checks)).toHaveLength(1);
    expect(trouble(checks)[0]).toMatchObject({ level: "bad" });
    expect(trouble(checks)[0]!.text).toContain(said);
    expect(trouble(checks)[0]!.fix).toContain("cxstatusline");
    expect(alive(JSON.parse(readFileSync(log, "utf8")).pid)).toBe(false);
  });

  test("a footer tool Codex does not see is bad", async () => {
    const checks = await doctor(machine({ codex: { status: [{ name: "cxstatusline", toolsError: "spawn failed" }] } }).deps);
    expect(trouble(checks)[0]!.text).toContain("spawn failed");
    expect(trouble(checks)[0]!.fix).toBeDefined();
  });

  test("patched leftovers are a warning that says what to run", async () => {
    const m = machine();
    write(m.paths.hooksFile, JSON.stringify({ hooks: { SessionStart: [hookEntry("/abs/cxstatusline")] } }));
    const before = tree(m.root);
    const checks = await doctor(m.deps);
    expect(trouble(checks)).toEqual([expect.objectContaining({ level: "warn" })]);
    expect(trouble(checks)[0]!.fix).toContain("`cxstatusline install`");
    expect(tree(m.root)).toEqual(before);
  });

  test("a settings file that cannot be used is a warning, and stays as it is", async () => {
    const m = machine();
    write(m.paths.settingsFile, "{ nope");
    const checks = await doctor(m.deps);
    expect(trouble(checks)).toEqual([expect.objectContaining({ level: "warn" })]);
    expect(trouble(checks)[0]!.text).toContain("not valid JSON");
    expect(trouble(checks)[0]!.fix).toContain(m.paths.settingsFile);
    expect(readFileSync(m.paths.settingsFile, "utf8")).toBe("{ nope");
  });

  test("counts the command cache and gives the age of the oldest entry", async () => {
    const m = machine();
    write(join(m.paths.commandCacheDir, "a.json"), "{}");
    write(join(m.paths.commandCacheDir, "b.json"), "{}");
    const later = () => new Date(Date.now() + 3 * 3_600_000);
    expect(all(await doctor({ ...m.deps, now: later }))).toContain("command cache: 2 entries (oldest: 3h)");
  });

  const widget = (id: string) => ({ id, type: "model" });
  const layout = (...lines: unknown[][]) => JSON.stringify({ version: CURRENT_VERSION, lines });

  test.each([
    ["registered elsewhere", true],
    ["registered without them", false],
  ])("reads settings and cache where the provider will: %s", async (_name, registered) => {
    const made = machine();
    const other = join(made.root, "other");
    const shell = join(made.root, "shell");
    const env: Env = registered ? { ...made.env, XDG_CONFIG_HOME: shell, XDG_CACHE_HOME: shell } : made.env;
    const provider = registered ? { XDG_CONFIG_HOME: other, XDG_CACHE_HOME: other } : {};
    // The registered provider falls back to HOME when nothing is registered for it.
    const used = registered ? other : join(made.env.HOME!, ".config");
    const cache = registered ? other : join(made.env.HOME!, ".cache");
    const unused = registered ? shell : join(made.root, "elsewhere");
    write(made.state, JSON.stringify({ config: {
      mcp_servers: { cxstatusline: { command: process.execPath, args: [made.script, "provider"], env: provider } },
      tui: { status_line_provider: OURS },
    } }));
    write(join(used, "cxstatusline", "settings.json"), "{ nope");
    write(join(cache, "cxstatusline", "commands", "a.json"), "{}");
    const shellEnv: Env = registered ? env : { ...env, XDG_CONFIG_HOME: unused, XDG_CACHE_HOME: unused };
    const checks = await doctor({ ...made.deps, env: shellEnv, paths: resolvePaths(shellEnv) });
    expect(trouble(checks)).toHaveLength(1);
    expect(trouble(checks)[0]!.text).toContain(join(used, "cxstatusline", "settings.json"));
    expect(all(checks)).toContain("command cache: 1 entry");
  });

  test("a managed background server is a note with the command to stop it, which is not run", async () => {
    const m = machine({ codex: { daemon: true } });
    const calls = join(m.root, "calls");
    program(m.codex, `echo "$@" >> '${calls}'\nexec '${process.execPath}' '${FAKE_CODEX}' "$@"`);
    const checks = await doctor(m.deps);
    expect(trouble(checks)).toEqual([{
      level: "note",
      text: "If a conversation opened before the installation shows no footer, stop Codex's background server once with "
        + `\`${m.codex} app-server daemon stop\`. This can interrupt running work. If you have done this since installing, ignore this line.`,
    }]);
    expect(readFileSync(calls, "utf8")).not.toContain("daemon stop");
  });

  test("an older background server is a warning, managed or not", async () => {
    const old = { status: "running", appServerVersion: "0.165.0" };
    const [check] = trouble(await doctor(machine({ codex: { daemon: old } }).deps));
    expect(check).toEqual({
      level: "warn",
      text: "Codex's background server is version 0.165.0, older than 0.178.0, so the footer stays mostly empty until the server is stopped once.",
      fix: "Stop it once.",
    });
  });

  test("names the old patched copy the background server starts from", async () => {
    const m = machine();
    const copy = daemonCopy(m.deps.paths);
    expect(trouble(await doctor(m.deps))).toEqual([{
      level: "bad",
      text: `Codex's background server starts from a copy of the old patched Codex (${copy.release}), so the footer stays mostly empty`,
      fix: "Run `cxstatusline install`.",
    }]);
  });

  test.each([
    ["no daemon manages", { status: "running" }],
    ["answers with something else", "running"],
  ])("a background server that %s is not mentioned", async (_name, daemon) => {
    expect(trouble(await doctor(machine({ codex: { daemon } }).deps))).toEqual([]);
  });

  test("rows that Codex cannot show without fullscreen are a warning", async () => {
    const never = { status_line_provider: OURS, alternate_screen: "never" };
    const m = machine({ codex: { managed: never } });
    write(m.paths.settingsFile, layout([widget("a")], [widget("b")]));
    const checks = await doctor(m.deps);
    expect(trouble(checks)).toEqual([expect.objectContaining({ level: "warn" })]);
    expect(trouble(checks)[0]!.text).toContain("alternate_screen");
    expect(trouble(checks)[0]!.text).toContain("2 rows");
    write(m.paths.settingsFile, layout([widget("a")], []));
    expect(trouble(await doctor(m.deps))).toEqual([]);
  });

  test("a layout without widgets is a warning", async () => {
    const m = machine();
    write(m.paths.settingsFile, layout([], []));
    const checks = await doctor(m.deps);
    expect(trouble(checks)).toEqual([expect.objectContaining({ level: "warn" })]);
    expect(trouble(checks)[0]!.text).toContain("no widgets, so Codex shows the word `codex` where the footer should be");
    expect(trouble(checks)[0]!.fix).toContain(m.paths.settingsFile);
  });

  test("our launcher is named second, as what `codex` starts", async () => {
    const m = machine();
    program(m.paths.wrapperPath, `${WRAPPER_MARKER_V2}\nexit 1`);
    const checks = await doctor(m.deps);
    expect(trouble(checks)).toEqual([checks[1]!]);
    expect(checks[1]).toMatchObject({ level: "bad" });
    expect(checks[1]!.text).toContain("typing `codex` starts the patched build");
    expect(checks[1]!.fix).toContain("cxstatusline install");
  });

  test("a later question that fails keeps what was already found", async () => {
    const open: DoctorDeps["openCodex"] = async (bin, env) => {
      const client = await openCodex(bin, env);
      return {
        close: client.close,
        request: (method, params) =>
          method === "mcpServerStatus/list" ? Promise.reject(new Error("went away")) : client.request(method, params),
      };
    };
    const checks = await doctor({ ...machine().deps, openCodex: open });
    expect(all(checks)).toContain("cxstatusline is the selected status line");
    expect(all(checks)).toContain("the registered provider answers");
    expect(trouble(checks)).toEqual([expect.objectContaining({ level: "bad" })]);
    expect(trouble(checks)[0]!.text).toContain("went away");
  });
});
