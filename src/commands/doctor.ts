/**
 * `cxstatusline doctor`: answers "why do I not see my footer?". The checks run in the order the
 * footer depends on them, so the first bad one is the cause. It changes nothing.
 */
import { accessSync, constants, existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { readUpstreamVersion } from "../codex/upstream";
import type { Env, Runner } from "../env";
import { backupNote } from "../native/backup";
import { daemonCopies } from "../legacy/daemon-copy";
import { hasPatchedSetup, isOurLauncher } from "../legacy/patched-setup";
import type { CodexClient, openCodex } from "../native/codex-client";
import { SERVER_NAME } from "../native/names";
import { confirm, featureEnabled, OURS, type Selection } from "../native/registration";
import { type Paths, resolvePaths } from "../paths";
import { DEFAULT_SETTINGS, type Settings } from "../types/Settings";
import { parseSettings } from "../utils/config";
import { formatDuration } from "../utils/format";
import { word } from "../sh";
import { compareSemver, parseSemver } from "../version";
import { codexToUse, daemonNote, MINIMUM_CODEX, providerProblem, reasonOf, serverEnv, TIMEOUT_MS } from "./codex-check";

export interface Check {
  readonly level: "ok" | "note" | "warn" | "bad";
  readonly text: string;
  readonly fix?: string;
}

export interface DoctorDeps {
  readonly env: Env;
  readonly paths: Paths;
  readonly run: Runner;
  /** The real path of the running cxstatusline. */
  readonly script: string;
  openCodex: typeof openCodex;
  now(): Date;
  /** How long our own provider may take to answer. */
  readonly providerTimeoutMs?: number;
}

const RUN_INSTALL = "Run `cxstatusline install`.";
/** Nothing can be under a device, so a provider told to look there finds no settings. */
const NO_CONFIG = "/dev/null/cxstatusline-doctor";

const ok = (text: string): Check => ({ level: "ok", text });
const warn = (text: string, fix: string): Check => ({ level: "warn", text, fix });
const bad = (text: string, fix: string): Check => ({ level: "bad", text, fix });
interface Codex {
  readonly check: Check;
  /** Set when this Codex can be asked about the rest. */
  readonly bin?: string;
}

const noCodex = (problem: string): Check =>
  bad(`no Codex: ${problem}`, `Install Codex ${MINIMUM_CODEX} or later, then run \`cxstatusline install\`.`);

function codexCheck({ paths, env, run }: DoctorDeps): Codex {
  const found = codexToUse({ paths, env });
  if ("problem" in found) return { check: noCodex(found.problem) };
  const { bin } = found;
  const version = readUpstreamVersion(bin, (cmd, args) => run(cmd, args, { timeoutMs: TIMEOUT_MS }));
  if (!version) {
    return { check: bad(`\`${word(bin)} --version\` gave no version`, "Reinstall Codex, then run `cxstatusline doctor` again.") };
  }
  if (compareSemver(version, parseSemver(MINIMUM_CODEX)!) < 0) {
    // The full path: on a patched machine a bare `codex update` comes back to us.
    return { check: bad(`Codex ${version.raw} at ${bin} is older than ${MINIMUM_CODEX}`, `Run \`${word(bin)} update\`, then \`cxstatusline install\`.`) };
  }
  return { bin, check: ok(`Codex ${version.raw} at ${bin}`) };
}

/** The server as Codex would start it, every configuration layer applied. */
interface Entry {
  readonly command?: unknown;
  readonly args?: unknown;
  readonly enabled?: boolean;
  readonly env?: Readonly<Record<string, string>>;
  readonly env_vars?: readonly (string | { readonly name: string })[];
}

interface Started {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
}

interface Config {
  readonly mcp_servers?: Readonly<Record<string, Entry>>;
  readonly tui?: { readonly status_line_provider?: Selection | null; readonly alternate_screen?: string | null };
}

/** What Codex told, filled in as it answers, so that a later failure keeps the rest. */
interface Asked {
  readonly checks: Check[];
  /** What the registered provider gets to see: where it looks for its files. */
  providerEnv?: Env;
  alternateScreen?: string | null;
}

function startOf(entry: Entry, env: Env): Started | null {
  const { command, args = [] } = entry;
  if (typeof command !== "string" || !Array.isArray(args)) return null;
  const names = (entry.env_vars ?? []).map((item) => (typeof item === "string" ? item : item.name));
  return { command, args: args.map(String), env: serverEnv(env, names, entry.env) };
}

/** With the default layout: drawing the user's would run their custom commands. */
async function providerCheck({ command, args, env }: Started, timeoutMs: number): Promise<Check> {
  const problem = await providerProblem(command, args, { ...env, XDG_CONFIG_HOME: NO_CONFIG }, timeoutMs);
  if (problem === null) return ok("the registered provider answers");
  return bad(`the registered provider failed: ${problem}`,
    `${RUN_INSTALL} If it stays, reinstall cxstatusline with \`npm install -g cxstatusline\`.`);
}

function isProgram(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function realOr(path: string): string {
  try { return realpathSync(path); } catch { return path; }
}

/** The registered Node and script, then the program they make. */
async function startChecks(start: Started, deps: DoctorDeps): Promise<Check[]> {
  const { command, args } = start;
  const script = args[0] ?? "";
  const missing = [
    // A bare name is looked up on PATH when the provider is started below.
    ...(isAbsolute(command) && !isProgram(command) ? [bad(`the registered Node is missing: ${command}`, RUN_INSTALL)] : []),
    ...(existsSync(script) ? [] : [bad(`the registered script is missing: ${script}`, RUN_INSTALL)]),
  ];
  if (missing.length > 0) return missing;
  const registered = `Codex starts ${command} ${script}`;
  const same = realOr(script) === realOr(deps.script)
    ? ok(registered)
    : warn(`${registered}, not the cxstatusline you are running (${deps.script})`, `${RUN_INSTALL} It registers this one.`);
  return [same, await providerCheck(start, deps.providerTimeoutMs ?? TIMEOUT_MS)];
}

function selectionCheck(selection: Selection | null): Check {
  if (isDeepStrictEqual(selection, OURS)) return ok("cxstatusline is the selected status line");
  const other = selection === null || selection === "default" ? "its own status line" : `${selection.server}/${selection.tool}`;
  return bad(`Codex is using ${other} instead of cxstatusline`,
    `${RUN_INSTALL} A managed setting wins over it: then ask whoever manages this machine to remove \`tui.status_line_provider\`.`);
}

/** Everything that only Codex can say. */
async function codexChecks(client: CodexClient, deps: DoctorDeps, asked: Asked): Promise<void> {
  const { checks } = asked;
  const { config } = (await client.request("config/read", {})) as { config: Config };
  asked.alternateScreen = config.tui?.alternate_screen ?? null;
  const entry = config.mcp_servers?.[SERVER_NAME];
  const start = entry ? startOf(entry, deps.env) : null;
  if (start) asked.providerEnv = start.env;
  if (!(await featureEnabled(client))) {
    checks.push(bad("Codex has custom status lines switched off", "Set `tui_extensions_statusline = true` under `[features]` in Codex's config.toml."));
  }
  if (!entry) {
    checks.push(bad(`the ${SERVER_NAME} MCP server is not registered in Codex`, RUN_INSTALL));
    return;
  }
  if (entry.enabled === false) {
    checks.push(bad(`the ${SERVER_NAME} MCP server is switched off (\`enabled = false\`)`, `${RUN_INSTALL} It switches the server on.`));
  }
  checks.push(selectionCheck(config.tui?.status_line_provider ?? null));
  if (start) checks.push(...(await startChecks(start, deps)));
  else checks.push(bad(`the ${SERVER_NAME} registration has no command to start`, RUN_INSTALL));
  // Asked only when nothing above explains it: Codex would repeat what is already said.
  if (checks.some((check) => check.level === "bad")) return;
  const problem = await confirm(client);
  checks.push(problem === null
    ? ok("Codex sees the footer tool")
    : bad(problem, `${RUN_INSTALL} If it stays, start \`codex\` and open \`/mcp\` to see why the server fails.`));
}

async function askCodex(bin: string, deps: DoctorDeps): Promise<Asked> {
  const asked: Asked = { checks: [] };
  try {
    const client = await deps.openCodex(bin, deps.env as NodeJS.ProcessEnv);
    try {
      await codexChecks(client, deps, asked);
    } finally {
      await client.close();
    }
  } catch (error) {
    asked.checks.push(bad(`Codex could not be asked: ${reasonOf(error)}`,
      `Fix what Codex reports (often a mistake in its config.toml), then run \`cxstatusline doctor\` again.${backupNote(deps.paths)}`));
  }
  return asked;
}

/** A note, not a warning: opening `codex` starts a new server, so it is there on a healthy machine. */
function daemonChecks(bin: string, { run }: DoctorDeps, ours: boolean): Check[] {
  const note = daemonNote(bin, run);
  if (note === null) return [];
  // An old server of ours is named by `copyChecks`, with what to do.
  if (note.old) return ours ? [] : [warn(note.text, "Stop it once.")];
  // Doctor can run long after the installation, when the server may be a new one.
  return [{ level: "note", text: `${note.text} If you have done this since installing, ignore this line.` }];
}

function copyChecks([copy]: readonly string[]): Check[] {
  return copy === undefined ? []
    : [bad(`Codex's background server starts from a copy of the old patched Codex (${copy}), so the footer stays mostly empty`, RUN_INSTALL)];
}

function launcherChecks({ wrapperPath }: Paths): Check[] {
  if (!isOurLauncher(wrapperPath)) return [];
  return [bad(`typing \`codex\` starts the patched build: ${wrapperPath} is still the cxstatusline launcher`,
    "Run `cxstatusline install` to move to your own Codex, or `cxstatusline revert` to only go back to it.")];
}

function patchedCheck(paths: Paths): Check {
  return hasPatchedSetup(paths)
    ? warn("parts of the patched Codex from 0.26 or earlier are still installed",
      "Run `cxstatusline install` to move to your own Codex, or `cxstatusline revert` to only remove them.")
    : ok("nothing is left of a patched Codex");
}

/** What keeps a layout that is read fine from being seen. */
function layoutChecks(settings: Settings, file: string, alternateScreen: string | null | undefined): Check[] {
  const rows = settings.lines.filter((line) => line.length > 0).length;
  if (rows === 0) {
    return [warn(`the layout in ${file} has no widgets, so Codex shows the word \`codex\` where the footer should be`,
      `Add a widget with \`cxstatusline\`, or delete ${file} for the default layout.`)];
  }
  if (rows === 1 || alternateScreen !== "never") return [];
  return [warn(`Codex is set to \`tui.alternate_screen = "never"\`, so it shows only one of your ${rows} rows`,
    `Set \`tui.alternate_screen = "auto"\` in Codex's config.toml, or put the widgets of ${file} on one row.`)];
}

function settingsChecks(file: string, alternateScreen: string | null | undefined): Check[] {
  const fix = `Correct or delete ${file}; the default layout is shown meanwhile.`;
  const shown = (check: Check, settings: Settings) => [check, ...layoutChecks(settings, file, alternateScreen)];
  if (!existsSync(file)) return shown(ok(`settings: ${file} is absent, so the default layout is shown`), DEFAULT_SETTINGS);
  try {
    const { settings, error } = parseSettings(readFileSync(file, "utf8"));
    return shown(error ? warn(`${error} (${file})`, fix) : ok(`settings: ${file}`), settings);
  } catch (error) {
    return [warn(`settings cannot be read: ${reasonOf(error)}`, fix)];
  }
}

/** When the entry was last written, or null when it went away meanwhile. */
function writtenAt(path: string): number | null {
  try { return statSync(path).mtimeMs; } catch { return null; }
}

function cacheCheck(dir: string, now: Date): Check {
  if (!existsSync(dir)) return ok("command cache: 0 entries");
  try {
    const entries = readdirSync(dir).filter((name) => name.endsWith(".json"));
    const count = `command cache: ${entries.length} ${entries.length === 1 ? "entry" : "entries"}`;
    const times = entries.map((name) => writtenAt(join(dir, name))).filter((time) => time !== null);
    if (times.length === 0) return ok(count);
    return ok(`${count} (oldest: ${formatDuration(Math.max(0, now.getTime() - Math.min(...times)))})`);
  } catch (error) {
    return warn(`command cache cannot be read: ${reasonOf(error)}`, `Delete ${dir}.`);
  }
}

export async function doctor(deps: DoctorDeps): Promise<readonly Check[]> {
  const codex = codexCheck(deps);
  const asked: Asked = codex.bin === undefined ? { checks: [] } : await askCodex(codex.bin, deps);
  const launcher = launcherChecks(deps.paths);
  const copies = daemonCopies(deps.paths);
  // The files the footer reads are where the registered provider looks, not this shell.
  const files = asked.providerEnv ? resolvePaths(asked.providerEnv) : deps.paths;
  return [
    codex.check,
    ...launcher,
    ...copyChecks(copies),
    ...asked.checks,
    ...(codex.bin === undefined ? [] : daemonChecks(codex.bin, deps, copies.length > 0)),
    // The launcher line already says what to do about the rest of the patched build.
    ...(launcher.length > 0 ? [] : [patchedCheck(deps.paths)]),
    ...settingsChecks(files.settingsFile, asked.alternateScreen),
    cacheCheck(files.commandCacheDir, deps.now()),
  ];
}
