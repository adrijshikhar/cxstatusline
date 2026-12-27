/**
 * `cxstatusline install`: turns the footer on in the user's own Codex. A patched build from 0.26
 * or earlier is taken out first, after what can refuse has been asked. A change Codex will not use
 * is taken back.
 */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { constants } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { writeFileAtomic } from "../atomic";
import { readUpstreamVersion, resolveUpstream } from "../codex/upstream";
import type { Env, Runner } from "../env";
import { clearDaemonCopy, type Cleared, STOP_IT } from "../legacy/daemon-copy";
import { codexToRestore, hasPatchedSetup, isOurWrapper, MOVING, REVIEW_HOOKS, undoPatched } from "../legacy/patched-setup";
import { backUp, backupNote } from "../native/backup";
import type { CodexClient, openCodex } from "../native/codex-client";
import { changeConfig, type ChangeResult, inlineTableIn } from "../native/config-change";
import { type NativeState, readNativeState, stateFileToRead } from "../native/native-state";
import {
  buildRegistration, confirm, OURS, readAlternateScreen, readConfig, readSelection, registrationEdits,
  type Registration, type Selection,
} from "../native/registration";
import { settingsReader } from "../native/settings-file";
import type { Paths } from "../paths";
import { word } from "../sh";
import { compareSemver, parseSemver, type SemVer } from "../version";
import { codexToUse, daemonNote, MINIMUM_CODEX, providerProblem, reasonOf, serverEnv, TIMEOUT_MS } from "./codex-check";

export interface InstallDeps {
  readonly env: Env;
  readonly paths: Paths;
  readonly run: Runner;
  /** The real path of the running cxstatusline, which Codex will start. */
  readonly script: string;
  readonly node: string;
  readonly isTTY: boolean;
  say(line: string): void;
  ask(question: string): Promise<boolean>;
  openCodex: typeof openCodex;
  /** Where SIGINT and SIGTERM arrive while the configuration is being changed. */
  readonly signals?: Pick<NodeJS.EventEmitter, "on" | "off">;
  /** How long the check of our own provider may take. */
  readonly providerTimeoutMs?: number;
}

const UNCHANGED = "Nothing was changed.";
const OUR_PATHS = ["tui.status_line_provider", "mcp_servers.cxstatusline"];

/** What to tell the user a later refusal has left, once the patched build is gone. */
const BACK = "The patched Codex is gone, and the footer is off until `cxstatusline install` succeeds.";

/** Nothing to add while nothing has changed. */
const after = (untouched: string): string => (untouched === UNCHANGED ? "" : ` ${untouched}`);

interface Supported {
  readonly bin: string;
  /** What to tell the user a later refusal has left alone. */
  readonly untouched: string;
}

const versionOf = (bin: string, deps: InstallDeps): SemVer | null =>
  readUpstreamVersion(bin, (cmd, args) => deps.run(cmd, args, { timeoutMs: TIMEOUT_MS }));

const tooOld = (version: SemVer): boolean => compareSemver(version, parseSemver(MINIMUM_CODEX)!) < 0;

const updateCommand = (bin: string): string => `\`${word(bin)} update\``;

/** Null when the user agrees to updating this old Codex, otherwise the line that refuses. */
async function updateRefused(bin: string, version: SemVer, yes: boolean, untouched: string, deps: InstallDeps): Promise<string | null> {
  const update = updateCommand(bin);
  const question = `Your own Codex is ${version.raw}, and the footer needs ${MINIMUM_CODEX} or later. Update it now with ${update}?`;
  if (yes || (deps.isTTY && (await deps.ask(question)))) return null;
  return `Codex ${version.raw} at ${bin} is older than ${MINIMUM_CODEX}.${after(untouched)} Update it with ${update}, then run \`cxstatusline install\` again.`;
}

/** The Codex to install into, updated first if the user agrees; or the exit code. */
async function supportedCodex(yes: boolean, untouched: string, deps: InstallDeps, updated = false): Promise<Supported | number> {
  const refuse = (line: string): number => {
    deps.say(line);
    return 1;
  };
  const codex = codexToUse(deps);
  if ("problem" in codex) {
    return refuse(`cxstatusline needs Codex ${MINIMUM_CODEX} or later: ${codex.problem}.${after(untouched)} Install Codex, then run \`cxstatusline install\` again.`);
  }
  const { bin } = codex;
  const version = versionOf(bin, deps);
  if (!version) return refuse(`\`${word(bin)} --version\` gave no version.${after(untouched)} Reinstall Codex, then run \`cxstatusline install\` again.`);
  if (!tooOld(version)) {
    return { bin, untouched: updated ? `Codex was updated to ${version.raw}.${after(untouched)}` : untouched };
  }
  if (updated) {
    return refuse(`Codex ${version.raw} at ${bin} is still older than ${MINIMUM_CODEX} after the update.${after(untouched)} Update Codex, then run \`cxstatusline install\` again.`);
  }
  const refused = await updateRefused(bin, version, yes, untouched, deps);
  if (refused !== null) return refuse(refused);
  const update = updateCommand(bin);
  if (deps.run(bin, ["update"], { interactive: true }).status !== 0) {
    const left = untouched === UNCHANGED ? "so cxstatusline changed nothing." : untouched;
    return refuse(`${update} failed. ${left} Update Codex, then run \`cxstatusline install\` again.`);
  }
  return supportedCodex(yes, untouched, deps, true);
}

/** `npx`, `bunx`, `pnpm dlx` and `yarn dlx` run from a folder that can be emptied, which would leave Codex with no program. */
const isTemporary = (script: string): boolean => /\/(_npx|bunx-[^/]*|pnpm\/dlx|xfs-[0-9a-f]+\/dlx-\d+)\//.test(script);

/** Starts exactly what will be registered. Null, or what is wrong and what to do. */
async function checkOurs(registration: Registration, deps: InstallDeps, untouched: string): Promise<string | null> {
  const env = serverEnv(deps.env, registration.env_vars, registration.env);
  const problem = await providerProblem(registration.command, registration.args, env, deps.providerTimeoutMs ?? TIMEOUT_MS);
  return problem === null ? null
    : `The cxstatusline footer provider does not work: ${problem}. ${untouched} Run \`cxstatusline doctor\`, then \`cxstatusline install\` again.`;
}

/** For a table Codex cannot write into. */
const inlineAdvice = (reason: string, table: string, untouched: string): string =>
  `${reason}. Write it as a \`[${table}]\` table, then run \`cxstatusline install\` again. ${untouched}`;

/** What can refuse, asked while the patched build still works. */
async function blockedBeforeMove(deps: InstallDeps): Promise<string | null> {
  const inline = inlineTableIn(join(deps.paths.codexHome, "config.toml"), OUR_PATHS);
  if (inline) return inlineAdvice(inline.reason, inline.table, UNCHANGED);
  return checkOurs(buildRegistration(deps), deps, UNCHANGED);
}

/**
 * `previous` is what was selected right before this install. Our own selection says nothing about
 * that, so then the stored answer stays.
 */
function rememberPrevious(paths: Paths, selection: Selection | null): void {
  const file = paths.nativeStateFile;
  const source = stateFileToRead(paths);
  const stored = readNativeState(source);
  const previous = isDeepStrictEqual(selection, OURS) ? (stored?.previous ?? null) : selection;
  if (source === file && stored && isDeepStrictEqual(stored.previous, previous)) return;
  const state: NativeState = { version: 1, previous };
  writeFileAtomic(file, `${JSON.stringify(state, null, 2)}\n`);
}

const readText = (file: string): string | null => (existsSync(file) ? readFileSync(file, "utf8") : null);

/** Registers the footer, or leaves the configuration and native.json as they were. */
async function register(writer: CodexClient, open: () => Promise<CodexClient>, registration: Registration, save: () => void, deps: InstallDeps): Promise<ChangeResult> {
  const edits = await registrationEdits(writer, registration);
  if (edits.length > 0) save();
  const file = deps.paths.nativeStateFile;
  const stored = readText(file);
  // Before the configuration, so a kill in between loses nothing.
  rememberPrevious(deps.paths, await readSelection(writer));
  const result = await changeConfig({
    writer,
    open,
    edits,
    check: confirm,
    ...(deps.signals && { signals: deps.signals }),
  });
  // While our keys may still be there, `revert` needs what was just stored.
  if (!result.ok && result.restored) {
    if (stored === null) rmSync(file, { force: true });
    else writeFileAtomic(file, stored);
  }
  return result;
}

/** Null to go on, otherwise the exit code: another footer tool is only replaced on a yes. */
async function keepOther(selection: Selection | null, yes: boolean, untouched: string, deps: InstallDeps): Promise<number | null> {
  if (yes || selection === null || selection === "default" || isDeepStrictEqual(selection, OURS)) return null;
  const other = `Codex is using the status line provider ${selection.server}/${selection.tool}.`;
  if (!deps.isTTY) {
    deps.say(`${other}${after(untouched)} Run \`cxstatusline install -y\` to replace it.`);
    return 1;
  }
  if (await deps.ask(`${other} Replace it with cxstatusline?`)) return null;
  deps.say(`Installation cancelled. ${untouched}`);
  return 0;
}

function notes(rows: number, screen: string | null, bin: string, copyLeft: boolean, deps: InstallDeps): void {
  if (rows > 1 && screen === "never") {
    deps.say(`Warning: Codex is set not to use fullscreen (tui.alternate_screen = "never"), so it shows only one of your ${rows} footer rows.`);
  }
  // A copy that is left has been explained already, with what to do.
  const daemon = copyLeft ? null : daemonNote(bin, deps.run);
  if (daemon !== null) deps.say(daemon.text);
}

async function sayWhatNext(client: CodexClient, configFile: string, bin: string, copyLeft: boolean, deps: InstallDeps): Promise<void> {
  try {
    const rows = settingsReader(deps.paths.settingsFile)().lines.filter((line) => line.length > 0).length;
    notes(rows, await readAlternateScreen(client), bin, copyLeft, deps);
  } catch {
    // The footer is set up: a note that cannot be worked out is left out, not reported as a failure.
  }
  deps.say(`The footer is on in ${configFile}. Start a new Codex conversation to see it.`);
}

/**
 * After stock Codex is back: the background server must not go on from the patched copy. `-y` does
 * not answer this question, because stopping the server can interrupt running work.
 */
async function clearCopy(bin: string, deps: InstallDeps): Promise<Cleared> {
  const cleared = await clearDaemonCopy(deps, bin, async () => deps.isTTY && (await deps.ask(STOP_IT)));
  for (const line of cleared.lines) deps.say(line);
  return cleared;
}

async function withCodex<T>(open: () => Promise<CodexClient>, use: (client: CodexClient) => Promise<T>): Promise<T> {
  const client = await open();
  try {
    return await use(client);
  } finally {
    await client.close();
  }
}

/** The provider selected now, or undefined when the Codex there is cannot say. */
async function selectionNow(deps: InstallDeps): Promise<Selection | null | undefined> {
  const codex = codexToUse(deps);
  if ("problem" in codex) return undefined;
  try {
    return await withCodex(() => deps.openCodex(codex.bin, deps.env as NodeJS.ProcessEnv), readSelection);
  } catch {
    return undefined; // asked again once the user's own Codex is there
  }
}

interface Moved {
  /** The user has already agreed to what `install` replaces. */
  readonly agreed: boolean;
  /** The user has already agreed to updating their old Codex. */
  readonly update: boolean;
}

/** Takes the patched build out. The exit code when that stops the run. */
async function move(yes: boolean, save: () => void, deps: InstallDeps): Promise<number | Moved> {
  const blocked = await blockedBeforeMove(deps);
  if (blocked !== null) {
    deps.say(blocked);
    return 1;
  }
  const selection = await selectionNow(deps);
  const stopped = selection === undefined ? null : await keepOther(selection, yes, UNCHANGED, deps);
  if (stopped !== null) return stopped;
  // Asked now, because refusing costs nothing yet; updated only after the undo, so that Codex's
  // updater cannot replace our launcher.
  const own = codexToRestore(deps.paths) ?? resolveUpstream(deps.paths, deps.env, isOurWrapper);
  const version = own === null ? null : versionOf(own, deps);
  const update = version !== null && tooOld(version);
  if (update) {
    const refused = await updateRefused(own!, version, yes, UNCHANGED, deps);
    if (refused !== null) {
      deps.say(refused);
      return 1;
    }
  }
  save();
  deps.say(MOVING);
  const failure = undoPatched(deps, "install");
  if (failure !== null) {
    deps.say(`${failure}${backupNote(deps.paths)}`);
    return 1;
  }
  deps.say(REVIEW_HOOKS);
  return { agreed: yes || selection !== undefined, update };
}

async function turnOn(open: () => Promise<CodexClient>, { bin, untouched }: Supported, replace: boolean, save: () => void, deps: InstallDeps): Promise<number> {
  const { file } = await withCodex(open, readConfig);
  const inline = inlineTableIn(file, OUR_PATHS);
  if (inline) {
    deps.say(inlineAdvice(inline.reason, inline.table, untouched));
    return 1;
  }
  const stopped = await keepOther(await withCodex(open, readSelection), replace, untouched, deps);
  if (stopped !== null) return stopped;
  const registration = buildRegistration(deps);
  const problem = await checkOurs(registration, deps, untouched);
  if (problem !== null) {
    deps.say(problem);
    return 1;
  }
  // A new client: the user may have changed things while the question waited.
  return withCodex(open, async (writer) => {
    // From here something may have been written, so a failure no longer says that nothing was.
    const result = await register(writer, open, registration, save, deps).catch((error: unknown) => {
      throw new Error(`${reasonOf(error)}.${backupNote(deps.paths)} Run \`cxstatusline doctor\` to see what is set`, { cause: "written" });
    });
    if (!result.ok) {
      // An inline table can still appear here, written while the question waited.
      deps.say(result.inlineTable
        ? inlineAdvice(result.reason, result.inlineTable, untouched)
        : `Codex will not show the footer: ${result.reason}. ${result.note}${after(untouched)}${backupNote(deps.paths)}`);
      return result.signal ? 128 + constants.signals[result.signal] : 1;
    }
    await sayWhatNext(writer, file, bin, (await clearCopy(bin, deps)).left, deps);
    return 0;
  });
}

/** Copies the files once in a run, right before the first change. */
function saver(deps: InstallDeps): () => void {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const dir = backUp(deps.paths);
    if (dir !== null) deps.say(`Your files from before are copied to ${dir}.`);
  };
}

export async function runInstall(flags: { readonly yes: boolean }, deps: InstallDeps): Promise<number> {
  // Before anything else, so that a copy that will not stay does not get as far as an update.
  if (isTemporary(deps.script)) {
    deps.say("This cxstatusline runs from a temporary folder that can be deleted at any time. Run `npm install -g cxstatusline`, then `cxstatusline install`.");
    return 1;
  }
  const configFile = join(deps.paths.codexHome, "config.toml");
  try {
    readText(configFile);
  } catch (error) {
    deps.say(`cxstatusline cannot read ${configFile}: ${reasonOf(error)}. ${UNCHANGED} Make the file readable, then run \`cxstatusline install\` again.`);
    return 1;
  }
  let codex: Supported | number | undefined;
  try {
    const save = saver(deps);
    const moved = hasPatchedSetup(deps.paths) ? await move(flags.yes, save, deps) : null;
    if (typeof moved === "number") return moved;
    const found = (codex = await supportedCodex(flags.yes || moved?.update === true, moved ? BACK : UNCHANGED, deps));
    if (typeof found === "number") return found;
    const open = () => deps.openCodex(found.bin, deps.env as NodeJS.ProcessEnv);
    return await turnOn(open, found, moved?.agreed ?? flags.yes, save, deps);
  } catch (error) {
    if (typeof codex !== "object") {
      deps.say(`cxstatusline install failed: ${reasonOf(error)}`);
    } else if (error instanceof Error && error.cause === "written") {
      deps.say(`cxstatusline install could not finish with the Codex at ${codex.bin}: ${error.message}, then run \`cxstatusline install\` again.`);
    } else {
      deps.say(`cxstatusline install could not work with the Codex at ${codex.bin}: ${reasonOf(error)}. ${codex.untouched}${backupNote(deps.paths)} Check that this Codex starts and can read its configuration, then run \`cxstatusline install\` again.`);
    }
    return 1;
  }
}
