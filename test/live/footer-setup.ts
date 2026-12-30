/**
 * Our provider in a run's home, registered as `cxstatusline install` will register it, and the
 * settings it draws.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildRegistration, nodePath, type Registration } from "../../src/native/registration";
import type { Settings } from "../../src/types/Settings";
import type { UiNode } from "../../src/native/tree";
import type { Home } from "./harness";
import { windowsProfile } from "./home";

const BUNDLE = resolve(import.meta.dir, "../../node_modules/.cache/cx-reference/cxstatusline.js");
const TAP = join(import.meta.dir, "fixtures", "tap.cjs");

export interface Provider {
  /** For the harness's `config` option. */
  readonly config: string;
  /** The path of the provider as it appears in its command line. */
  readonly script: string;
  /** The tree of the provider's latest footer answer, or undefined before the first. */
  tree(): UiNode | undefined;
}

const toml = (value: unknown): string => JSON.stringify(value);
const table = (entries: Readonly<Record<string, string>>): string =>
  `{ ${Object.entries(entries).map(([key, value]) => `${key} = ${toml(value)}`).join(", ")} }`;

/** The tree of the latest complete answer in the tap, which may end in the middle of a line. */
function latestTree(log: string): UiNode | undefined {
  if (!existsSync(log)) return undefined;
  const lines = readFileSync(log, "utf8").split("\n").slice(0, -1);
  const answer = lines.filter((line) => line.includes('"contents"')).at(-1);
  if (answer === undefined) return undefined;
  const { result } = JSON.parse(answer) as { result: { contents: [{ text: string }] } };
  return JSON.parse(result.contents[0].text) as UiNode;
}

/**
 * The bundle is reached through a link inside the home: the harness then knows the provider's
 * process for this run's, and nothing Codex is told names this repository.
 */
export function addProvider(home: Home): Provider {
  const bin = join(home.root, "bin");
  mkdirSync(bin, { recursive: true });
  const script = join(bin, "footer.js");
  const tap = join(bin, "tap.cjs");
  if (!existsSync(script)) symlinkSync(BUNDLE, script);
  if (!existsSync(tap)) symlinkSync(TAP, tap);
  const log = join(home.root, "tap.jsonl");
  // `node` as the user would have it: under `bun test`, execPath is Bun.
  const node = nodePath(process.env, Bun.which("node")!);
  const entry = buildRegistration({ node, script, env: { ...home.env, CXSTATUSLINE_TAP: log } });
  const config = providerConfig({ ...entry, env: { ...entry.env, NODE_OPTIONS: `--require=${tap}` } });
  // A run that shares the home must not read the footer of the run before it.
  rmSync(log, { force: true });
  return { config, script, tree: () => latestTree(log) };
}

function providerConfig(entry: Registration): string {
  // A top-level key, so before the tables: without it Codex has no thinking effort to show.
  return `
model_reasoning_effort = "high"
[tui]
status_line_provider = { server = "cxstatusline", tool = "statusline" }
[mcp_servers.cxstatusline]
command = ${toml(entry.command)}
args = ${toml(entry.args)}
env = ${table(entry.env)}
env_vars = ${toml(entry.env_vars)}
`;
}

/** Start either provider directly or through the same test-only relay. */
export function comparisonProvider(home: Home, runtime: "Node" | "Rust", observe: boolean) {
  const node = Bun.which(process.platform === "win32" ? "node.exe" : "node")!;
  // Keep the run's root in every provider command line for process ownership checks.
  const windows = process.platform === "win32";
  const binary = windows ? "cxstatusline.exe" : "cxstatusline";
  const script = join(home.root, runtime === "Node" ? "cxstatusline.js" : windows ? "footer.exe" : "footer");
  const rust = resolve(import.meta.dir, "../../rust/provider/target/release", binary);
  if (windows && runtime === "Node") {
    for (const name of ["cxstatusline.js", "provider.js"]) {
      copyFileSync(resolve(import.meta.dir, "../../node_modules/.cache/cx-reference", name), join(home.root, name));
    }
    writeFileSync(join(home.root, "package.json"), '{"type":"module"}');
  } else {
    const place = windows ? copyFileSync : symlinkSync;
    if (!existsSync(script)) place(runtime === "Node" ? BUNDLE : rust, script);
  }
  const registration = buildRegistration({ node, script, env: home.env });
  const file = join(home.root, "footer.json");
  rmSync(file, { force: true });
  const command = runtime === "Node" ? node : script;
  const args = runtime === "Node" ? registration.args : ["provider"];
  const relay = join(home.root, "relay.cjs");
  if (observe) copyFileSync(join(import.meta.dir, "fixtures", "relay.cjs"), relay);
  const config = providerConfig({
    ...registration,
    // Stock Codex on Windows does not pass HOME to all MCP servers.
    env: { ...registration.env, HOME: home.root, ...windowsProfile(home.root) },
    command: observe ? node : command,
    args: observe ? [relay, file, command, ...args] : args,
  });
  return {
    config, script,
    clear: () => rmSync(file, { force: true }),
    tree: (): UiNode | undefined => existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined,
  };
}

export function writeSettings(home: Home, settings: object): void {
  const folder = join(home.env.XDG_CONFIG_HOME!, "cxstatusline");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "settings.json"), JSON.stringify(settings));
}

/** Runs Git in the project the way the user would, outside Codex. */
export function git(home: Home, ...args: readonly string[]): void {
  const identity = ["-c", "user.name=harness", "-c", "user.email=harness@example.invalid"];
  const { exitCode, stderr } = Bun.spawnSync(["git", ...identity, ...args], {
    cwd: home.project,
    env: { ...home.env, GIT_CONFIG_NOSYSTEM: "1" },
  });
  if (exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${stderr.toString()}`);
}

type Item = { readonly type: string } & Readonly<Record<string, unknown>>;

export function layout(rows: readonly (readonly Item[])[], extra: Partial<Settings> | object = {}): object {
  let id = 0;
  return { version: 3, colorLevel: 3, lines: rows.map((row) => row.map((item) => ({ id: String(++id), ...item }))), ...extra };
}

export const widgets = (...types: readonly string[]): Item[] => types.map((type) => ({ type }));

/** The widgets of each with a `|` between them. */
export const separated = (...items: readonly Item[]): Item[] =>
  items.flatMap((item, i) => (i ? [{ type: "separator" }, item] : [item]));

export const NORD = layout(
  [
    [...widgets("model", "thinking-effort", "git-branch", "git-changes"), { type: "flex-separator" }, { type: "version" }],
    widgets("context-bar", "tokens-total", "cache-hit-rate"),
    widgets("five-hour-usage", "weekly-usage", "session-name"),
  ],
  {
    powerline: {
      enabled: true,
      theme: "nord",
      separators: ["\uE0B0"],
      separatorInvertBackground: [false],
      startCaps: [],
      endCaps: ["\uE0B0"],
      autoAlign: false,
    },
  },
);

export const GRADIENT = layout(
  [
    separated(...widgets("model", "git-branch", "context-bar", "tokens-total")),
    separated(...widgets("session-name", "version", "five-hour-usage", "weekly-usage")),
    separated({ type: "custom-text", customText: "a full line of text under one gradient, from red to blue" }, ...widgets("git-changes")),
  ],
  { overrideForegroundColor: "gradient:hex:FF0000,hex:0000FF" },
);
