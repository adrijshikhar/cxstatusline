/** Shared by the install tests: a temporary home with a fake Codex and a fake install of ourselves. */
import { afterEach, expect } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { type InstallDeps, runInstall } from "../../src/commands/install";
import type { Env, Runner } from "../../src/env";
import { openCodex } from "../../src/native/codex-client";
import { resolvePaths, type Paths } from "../../src/paths";
import { fakeProbe, fakeRequests } from "../fixtures/fake-requests.mjs";
import { tmpEnv } from "../helpers";
import { linkFakeCodex, linkPatchedCodex, PATCHED_VERSION } from "./fake-launcher";
import { generationWrapperScript, installHook } from "../legacy/patched-build";

const FAKE_PROVIDER = resolve(import.meta.dir, "../fixtures/fake-provider.ts");
export const OURS = { server: "cxstatusline", tool: "statusline" };
export const THEIRS = { server: "other", tool: "footer" };
export const done = (m: { readonly configFile: string }): string =>
  `The footer is on in ${m.configFile}. Start a new Codex conversation to see it.`;

/** What was said, without where the backup went: the tests for that are their own. */
export const plain = (said: readonly string[]): string[] => said
  .filter((line) => !line.startsWith("Your files from before are copied"))
  .map((line) => line.replace(/ Your files from before are in \S+Z\./, ""));

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

export function executable(path: string, body: string): void {
  rmSync(path, { force: true }); // Replacing a hard link must not modify the other fixtures.
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
  chmodSync(path, 0o755);
}

export interface Options {
  readonly state?: object;
  readonly env?: Env;
  /** Where the fake `codex` goes, under the temporary home; null for a machine without one. */
  readonly codex?: string | null;
  readonly answer?: boolean;
  /** The patched build is installed: `codex` is our launcher and the fake is the recorded stock one. */
  readonly patched?: boolean;
  /** The fake 0.26.0 revert fails and changes nothing. */
  readonly oldRevertFails?: boolean;
}

/** What the patched build left: a launcher, its generation and the session hook. */
function leavePatched(paths: Paths, stock: string): void {
  const generation = join(paths.generationsDir, `${PATCHED_VERSION}-20261201T000000-aaaaaa`);
  linkPatchedCodex(generation, stock);
  symlinkSync(generation, paths.currentGeneration);
  executable(paths.wrapperPath, generationWrapperScript(paths.currentGeneration, "/cx"));
  installHook(paths.hooksFile, "/cx");
  mkdirSync(paths.stateDir, { recursive: true });
  writeFileSync(join(paths.stateDir, "state.json"), JSON.stringify({ version: 1, launcher_restore: { kind: "symlink", target: stock } }));
}

/** What `cxstatusline@0.26.0 revert` does to that. */
function oldRevert(paths: Paths, stock: string): void {
  rmSync(paths.libexecDir, { recursive: true, force: true });
  rmSync(paths.wrapperPath);
  symlinkSync(stock, paths.wrapperPath);
  writeFileSync(paths.hooksFile, `${JSON.stringify({ hooks: {} })}\n`);
}

/** The newest backup's files and their text, or null when there is none. */
export function backup(paths: Paths): Record<string, string> | null {
  const dir = join(paths.stateDir, "backup");
  if (!existsSync(dir)) return null;
  const newest = join(dir, readdirSync(dir).sort().at(-1)!);
  return Object.fromEntries(readdirSync(newest).map((name) => [name, readFileSync(join(newest, name), "utf8")]));
}

/** A temporary home with a fake Codex and a fake install of ourselves. */
export function machine(options: Options = {}) {
  const { env: base, root } = tmpEnv();
  roots.push(root);
  const stateFile = join(root, "fake-codex.json");
  writeFileSync(stateFile, JSON.stringify(options.state ?? {}));
  const binDir = resolvePaths(base).binDir;
  const onPath = options.patched ? { PATH: `${binDir}:${base.PATH}` } : {};
  const env: Env = { ...base, ...onPath, FAKE_CODEX_STATE: stateFile, ...options.env };
  const paths = resolvePaths(env);
  const codex = join(root, options.codex ?? (options.patched ? "stock/codex" : "usr-bin/codex"));
  if (options.codex !== null) linkFakeCodex(codex);
  if (options.patched) leavePatched(paths, codex);
  const script = join(root, "lib", "cxstatusline.js");
  mkdirSync(dirname(script), { recursive: true });
  writeFileSync(script, `await import(${JSON.stringify(FAKE_PROVIDER)});\n`);

  const said: string[] = [];
  const asked: string[] = [];
  const ran: string[] = [];
  const spawnErrors: string[] = [];
  const cwds: (string | undefined)[] = [];
  const run: Runner = (cmd, args, opts) => {
    ran.push([cmd, ...args].join(" "));
    if (cmd === "npx") {
      cwds.push(opts?.cwd);
      if (options.oldRevertFails) return { status: 1, stdout: "", stderr: "no network\n" };
      oldRevert(paths, codex);
      return { status: 0, stdout: "restored\n", stderr: "" };
    }
    // No real process is looked at: nothing of ours is running.
    if (cmd === "ps") return { status: 0, stdout: "1 /sbin/launchd\n", stderr: "" };
    const r = spawnSync(cmd, [...args], { encoding: "utf8", env: env as NodeJS.ProcessEnv, timeout: opts?.timeoutMs });
    if (r.error && "code" in r.error && typeof r.error.code === "string") {
      const phase = args[0] === "--version" ? "--version" : args[1] === "daemon" ? "daemon" : "command";
      spawnErrors.push(`${phase}: ${r.error.code}`);
    }
    return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
  };
  const deps: InstallDeps = {
    env, paths, run, script,
    node: process.execPath,
    isTTY: true,
    say: (line) => { said.push(line); },
    ask: async (question) => { asked.push(question); return options.answer ?? false; },
    openCodex,
  };
  const state = () => JSON.parse(readFileSync(stateFile, "utf8"));
  const change = (next: object) => writeFileSync(stateFile, JSON.stringify({ ...state(), ...next }));
  const configFile = join(paths.codexHome, "config.toml");
  // The file is what counts once it is there; before the first write the state says what it holds.
  const config = () => (existsSync(configFile) ? JSON.parse(readFileSync(configFile, "utf8").replace(/^#.*$/gm, "")) : (state().config ?? {}));
  /** Writes the user's config.toml with a comment of their own, to compare byte for byte. */
  const userWrites = (value: object) => {
    const text = `# mine\n${JSON.stringify(value, null, 1)}\n`;
    mkdirSync(paths.codexHome, { recursive: true });
    writeFileSync(configFile, text);
    return text;
  };
  return { root, env, paths, codex, script, run, deps, said, asked, ran, spawnErrors, state, change, config, configFile, userWrites, cwds };
}

export type Machine = ReturnType<typeof machine>;

// Policy tests share the CLI fixture's probe answers. Only install gets this runner:
// revert still uses the machine's real run, even after in-process setup.
export function inProcessMachine(options?: Options): Machine {
  const m = configMachine(options);
  const run: Runner = (cmd, args, opts) => {
    const probe = cmd === m.codex && fakeProbe(args, m.state);
    if (!probe) return m.run(cmd, args, opts);
    m.ran.push([cmd, ...args].join(" "));
    return probe;
  };
  return { ...m, deps: { ...m.deps, run } };
}

// Rollback and daemon command checks keep real executable probes.
export function configMachine(options?: Options): Machine {
  const m = machine(options);
  const handlers = fakeRequests(m.configFile, m.change, () => { throw new Error("interrupt requires a subprocess"); });
  m.deps.openCodex = async (bin, env) => {
    expect(bin).toBe(m.codex);
    expect(env.CODEX_HOME).toBe(m.env.CODEX_HOME);
    return {
      request: async (method, params) => {
        const handler = handlers[method];
        if (!handler) throw new Error(`no method ${method}`);
        return handler(m.state(), params);
      },
      close: async () => {},
    };
  };
  return m;
}

export const install = (m: Machine, deps: Partial<InstallDeps> = {}, yes = false) => runInstall({ yes }, { ...m.deps, ...deps });

export function expectUntouched(m: Machine): void {
  expect(m.state().writes).toBeUndefined();
  expect(existsSync(m.paths.nativeStateFile)).toBe(false);
  expect(existsSync(m.paths.settingsFile)).toBe(false);
}

export async function expectStops(m: Machine, message: string, deps: Partial<InstallDeps> = {}): Promise<void> {
  expect(await install(m, deps)).toBe(1);
  expect(plain(m.said)).toEqual([message]);
  expectUntouched(m);
}

