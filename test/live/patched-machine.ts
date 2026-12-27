/**
 * A machine as cxstatusline 0.26.0 left it, with things of the user's own around ours. It is made
 * once, by the published package's own `install`, kept, and copied for every case.
 */
import { createHash } from "node:crypto";
import {
  chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync,
  rmSync, symlinkSync, unlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { codexConfig, createHome, type Home, stockCodex } from "./harness";
import { layout, writeSettings } from "./footer-setup";

export const OLD = "0.26.0";
export const PATCHED = "0.180.0";
export const OLD_CODEX = "0.154.0";
export const MARK = "MOVE-FOOTER";
const TARGET = "aarch64-apple-darwin";
const REPO = resolve(import.meta.dir, "../..");
const REPLAY = join(import.meta.dir, "fixtures", "release-cache.cjs");
const CACHE = join(tmpdir(), "cxstatusline-stock-codex", "move-over");

/** Only the home's own programs and the system's: the developer's `codex` must not be found. */
const pathOf = (root: string): string => [".local/bin", "npm/bin", "tools"].map((d) => join(root, d)).join(":") + ":/usr/bin:/bin:/usr/sbin:/sbin";

export const launcher = (home: Home): string => join(home.root, ".local", "bin", "codex");
export const cli = (home: Home): string => join(home.root, "npm", "lib", "node_modules", "cxstatusline", "dist", "cxstatusline.js");

const isolated = (home: Home): Home => ({ ...home, env: { ...home.env, PATH: pathOf(home.root) } });

export interface Ran {
  readonly code: number | null;
  readonly out: string;
}

export async function sh(home: Home, command: readonly string[], env: Record<string, string> = {}): Promise<Ran> {
  const proc = Bun.spawn([...command], { cwd: home.project, env: { ...home.env, ...env }, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 300_000 });
  const [out, errors, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return { code, out: out + errors };
}

/** `cxstatusline …` as the home has it installed now. */
export const cx = (home: Home, ...args: readonly string[]): Promise<Ran> => sh(home, ["node", cli(home), ...args]);

async function must(home: Home, command: readonly string[], env?: Record<string, string>): Promise<void> {
  const { code, out } = await sh(home, command, env);
  if (code !== 0) throw new Error(`${command.join(" ")} exited with ${code}: ${out}`);
}

/** The 0.26.0 `install`, which gets the patched build. The assets are kept beside the machine. */
export async function installOld(home: Home): Promise<void> {
  const assets = join(CACHE, "assets");
  mkdirSync(assets, { recursive: true });
  await must(home, ["node", cli(home), "install", "-y", "--codex-version", PATCHED], { NODE_OPTIONS: `--require=${REPLAY}`, RELEASE_CACHE: assets });
}

/** The user's own Codex, laid out as Codex's standalone installer does it. */
export async function standalone(home: Home, version: string): Promise<void> {
  const npmBin = await stockCodex(version);
  const vendor = join(dirname(dirname(npmBin)), "@openai", "codex-darwin-arm64", "vendor", TARGET);
  const root = join(home.codexHome, "packages", "standalone");
  const release = join(root, "releases", `${version}-${TARGET}`);
  mkdirSync(dirname(release), { recursive: true });
  await must(home, ["cp", "-Rc", vendor, release]);
  rmSync(join(root, "current"), { force: true });
  symlinkSync(release, join(root, "current"));
}

const HOOKS = {
  hooks: { SessionStart: [1, 2, 3, 4, 5, 6].map((n) => ({ hooks: [{ type: "command", command: `true tool-${n}` }] })) },
};

const CONFIG = `# my own notes
model_reasoning_effort = "high"

[tui]
# keep it still
animations = false

[mcp_servers.mine]
command = "/usr/bin/true"
args = ["--mine"]
enabled = false

[shell_environment_policy]
inherit = "all"

[profiles.quick]
model_reasoning_effort = "low"
`;

/** A second Codex, as one inside an app: what `upstream_bin` names on a real machine. */
function appCodex(home: Home): void {
  const file = join(home.root, "App", "codex");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "#!/bin/sh\necho codex-cli 0.180.0-alpha.5.1\n");
  chmodSync(file, 0o755);
  const state = join(home.env.XDG_STATE_HOME!, "cxstatusline", "state.json");
  writeFileSync(state, JSON.stringify({ ...JSON.parse(readFileSync(state, "utf8")), upstream_bin: file }, null, 2));
}

async function build(home: Home): Promise<void> {
  mkdirSync(join(home.root, "tools"));
  symlinkSync(realpathSync(Bun.which("node")!), join(home.root, "tools", "node"));
  const npm = realpathSync(Bun.which("npm")!);
  await must(home, ["node", npm, "install", "-g", "--prefix", join(home.root, "npm"), "--no-audit", "--no-fund", `cxstatusline@${OLD}`],
    { npm_config_cache: join(CACHE, "npm-cache") });
  await standalone(home, PATCHED);
  mkdirSync(dirname(launcher(home)), { recursive: true });
  symlinkSync(join(home.codexHome, "packages", "standalone", "current", "bin", "codex"), launcher(home));
  // The port is replaced on each run.
  writeFileSync(join(home.codexHome, "config.toml"), codexConfig(1, home.project, CONFIG));
  writeFileSync(join(home.codexHome, "hooks.json"), JSON.stringify(HOOKS, null, 2));
  writeSettings(home, layout([[{ type: "custom-text", customText: MARK }]]));
  await installOld(home);
  appCodex(home);
}

/** Makes the patched machine unless an earlier run has. */
export async function patchedMachine(): Promise<void> {
  if (existsSync(join(CACHE, "machine", "ORIGIN"))) return;
  mkdirSync(CACHE, { recursive: true });
  rmSync(join(CACHE, "machine"), { recursive: true, force: true });
  const home = isolated(createHome());
  try {
    await build(home);
    writeFileSync(join(home.root, "ORIGIN"), home.root);
    renameSync(home.root, join(CACHE, "machine"));
  } finally {
    await home.remove();
  }
}

/** What cxstatusline and the user wrote holds absolute paths, which a copy has to have its own of. */
function move(folder: string, from: string, to: string): void {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isSymbolicLink()) {
      const target = readlinkSync(path);
      if (!target.includes(from)) continue;
      unlinkSync(path);
      symlinkSync(target.replace(from, to), path);
    } else if (entry.isDirectory()) {
      if (entry.name !== "node_modules") move(path, from, to);
    } else if (lstatSync(path).size < 1_000_000) {
      const text = readFileSync(path, "utf8");
      if (text.includes(from)) writeFileSync(path, text.replaceAll(from, to));
    }
  }
}

/** A fresh copy of the patched machine. */
export async function copy(options: { readonly short?: boolean } = {}): Promise<Home> {
  const home = isolated(createHome(options));
  const machine = join(CACHE, "machine");
  const from = readFileSync(join(machine, "ORIGIN"), "utf8");
  rmSync(join(home.root, "project"), { recursive: true, force: true });
  await must({ ...home, project: home.root }, ["cp", "-Rc", `${machine}/.`, home.root]);
  move(home.root, from, home.root);
  // `install` moves over with 0.26.0's own `revert`, which it runs through npx.
  symlinkSync(realpathSync(Bun.which("npx")!), join(home.root, "tools", "npx"));
  return home;
}

/** This branch's build, or the published 0.26.0 again, in place of the installed package. */
export async function replacePackage(home: Home, by: "branch" | "old"): Promise<void> {
  const at = dirname(dirname(cli(home)));
  const source = by === "branch" ? REPO : join(CACHE, "machine", "npm", "lib", "node_modules", "cxstatusline");
  rmSync(join(at, "dist"), { recursive: true, force: true });
  await must(home, ["cp", "-R", join(source, "dist"), join(source, "package.json"), at]);
}

/** Everything in config.toml except what `install` sets. */
function theirConfig(text: string): unknown {
  const config = Bun.TOML.parse(text) as { tui?: Record<string, unknown>; mcp_servers?: Record<string, unknown> };
  delete config.tui?.status_line_provider;
  // Codex's own note to itself, written when it first runs.
  delete config.tui?.screen_reader_detection_done;
  delete config.mcp_servers?.cxstatusline;
  return config;
}

const digest = (path: string): string => createHash("sha256").update(readFileSync(path)).digest("hex");

/** What of the user's has to be the same whatever cxstatusline does. */
export function theirs(home: Home): unknown {
  const hooks = JSON.parse(readFileSync(join(home.codexHome, "hooks.json"), "utf8")) as { hooks: { SessionStart: unknown[] } };
  return {
    config: theirConfig(readFileSync(join(home.codexHome, "config.toml"), "utf8")),
    hooks: hooks.hooks.SessionStart.filter((group) => !JSON.stringify(group).includes("cxstatusline")),
    settings: digest(join(home.env.XDG_CONFIG_HOME!, "cxstatusline", "settings.json")),
    app: digest(join(home.root, "App", "codex")),
    releases: readdirSync(join(home.codexHome, "packages", "standalone", "releases")),
  };
}
