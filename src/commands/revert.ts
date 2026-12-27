/**
 * `cxstatusline revert`: takes the footer out of Codex's configuration, then puts stock Codex back
 * if the patched build is there. Settings stay.
 */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { readUpstreamVersion } from "../codex/upstream";
import type { Context } from "../context";
import { clearDaemonCopy } from "../legacy/daemon-copy";
import { hasPatchedSetup, MOVING, REVIEW_HOOKS, undoPatched } from "../legacy/patched-setup";
import { backUp, backupNote } from "../native/backup";
import { openCodex } from "../native/codex-client";
import { changeConfig } from "../native/config-change";
import { SERVER_NAME } from "../native/names";
import { readNativeState, stateFileToRead } from "../native/native-state";
import { OURS, readConfig, readSelection, unregistrationEdits, type Selection } from "../native/registration";
import { codexToUse, reasonOf, TIMEOUT_MS } from "./codex-check";

export interface RevertResult {
  readonly actions: readonly string[];
  readonly code: 0 | 1;
}

interface Step {
  readonly lines: readonly string[];
  readonly failed: boolean;
  /** The user stopped it: nothing more may follow. */
  readonly interrupted?: boolean;
}

const AGAIN = "Run `cxstatusline revert` again after that.";

/**
 * Our server or our selection as config.toml can spell them, so that a project folder of the same
 * name is not taken for an installation, and so that there is an answer without a working Codex.
 */
const OUR_KEYS = /(mcp_servers|\bserver)\W+cxstatusline|^\W*cxstatusline\W*[=.]/m;

function mentionsUs(configFile: string): boolean {
  try {
    return OUR_KEYS.test(readFileSync(configFile, "utf8"));
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ENOENT"; // unreadable: Codex has to say
  }
}

function describe(selection: Selection): string {
  return selection === "default" ? "Codex's own status line" : `the status line provider ${selection.server}/${selection.tool}`;
}

function selectionLine(selected: Selection | null, previous: Selection | null, recorded: boolean): string | null {
  if (isDeepStrictEqual(selected, OURS)) {
    if (previous !== null) return `put back ${describe(previous)}`;
    const why = recorded ? "none was set before cxstatusline" : "what was set before cxstatusline is not recorded";
    return `removed the status line selection: ${why}`;
  }
  return selected === null ? null : `kept ${describe(selected)}, which you chose after installing cxstatusline`;
}

/** Takes our keys out through Codex. Returns what was done, or why it could not be. */
async function unregister(ctx: Context, configFile: string): Promise<{ lines: string[]; used?: string } | { reason: string; interrupted?: boolean }> {
  const codex = codexToUse(ctx);
  if ("problem" in codex) return { reason: codex.problem };
  const open = () => openCodex(codex.bin, ctx.env as NodeJS.ProcessEnv);
  const source = stateFileToRead(ctx.paths);
  const stored = readNativeState(source);
  const writer = await open();
  try {
    const server = (await readConfig(writer)).user.mcp_servers?.[SERVER_NAME] !== undefined;
    const selected = await readSelection(writer);
    if (!server && !isDeepStrictEqual(selected, OURS)) return { lines: [] };
    const edits = await unregistrationEdits(writer, stored?.previous ?? null);
    const result = await changeConfig({
      writer,
      open,
      edits: edits.filter((edit) => server || edit.value !== null || edit.keyPath !== `mcp_servers.${SERVER_NAME}`),
      check: async () => null,
    });
    if (!result.ok) return { reason: `${result.reason}. ${result.note}`, interrupted: result.signal !== undefined };
    const removed = server ? [`removed the ${SERVER_NAME} MCP server from ${configFile}`] : [];
    const line = selectionLine(selected, stored?.previous ?? null, stored !== null);
    return { lines: line === null ? removed : [...removed, line], ...(stored && { used: source }) };
  } finally {
    await writer.close();
  }
}

function byHand(configFile: string, reason: string, previous: Selection | null): string[] {
  const restore = previous === null
    ? "delete it"
    : previous === "default"
      ? 'set it to "default"'
      : `set it to { server = ${JSON.stringify(previous.server)}, tool = ${JSON.stringify(previous.tool)} }`;
  return [
    `could not take cxstatusline out of Codex's configuration: ${reason}`,
    `By hand, in ${configFile}: delete \`mcp_servers.${SERVER_NAME}\` if it is there, and if \`tui.status_line_provider\` names cxstatusline, ${restore}.`,
    AGAIN,
  ];
}

/** The state file goes only once our keys are gone: until then a second run needs it. */
async function undoRegistration(ctx: Context): Promise<Step> {
  const configFile = join(ctx.paths.codexHome, "config.toml");
  // The shared file may be another home's: it goes only when it is what was used here.
  let stateFile = ctx.paths.nativeStateFile;
  let lines: string[] = [];
  if (mentionsUs(configFile)) {
    const outcome = await unregister(ctx, configFile).catch((error: unknown) => ({ reason: reasonOf(error), interrupted: false }));
    if ("reason" in outcome) {
      const reason = `${outcome.reason}${backupNote(ctx.paths)}`;
      return { lines: byHand(configFile, reason, readNativeState(stateFileToRead(ctx.paths))?.previous ?? null), failed: true, interrupted: outcome.interrupted === true };
    }
    lines = outcome.lines;
    stateFile = outcome.used ?? stateFile;
  }
  if (!existsSync(stateFile)) return { lines, failed: false };
  rmSync(stateFile);
  return { lines: [...lines, `removed ${stateFile}`], failed: false };
}

function removePatched({ env, paths, run, say }: Context): Step {
  if (!hasPatchedSetup(paths)) return { lines: [], failed: false };
  say(MOVING);
  const failure = undoPatched({ env, paths, run }, "revert");
  if (failure !== null) return { lines: [`${failure}${backupNote(paths)}`], failed: true };
  const codex = codexToUse({ paths, env });
  const works = "bin" in codex && readUpstreamVersion(codex.bin, (cmd, args) => run(cmd, args, { timeoutMs: TIMEOUT_MS })) !== null;
  const back = works ? "Your own Codex is back." : "The patched Codex is gone, but no working Codex of your own was found. Install Codex.";
  return { lines: [back, REVIEW_HOOKS], failed: false };
}

/** No question here: a server that still runs from the copy gets the commands to remove it. */
async function removeDaemonCopy(ctx: Context): Promise<Step> {
  const codex = codexToUse(ctx);
  const bin = "bin" in codex ? codex.bin : "codex";
  const { lines, left } = await clearDaemonCopy(ctx, bin, async () => false);
  return { lines, failed: left };
}

export async function revert(ctx: Context): Promise<RevertResult> {
  if (mentionsUs(join(ctx.paths.codexHome, "config.toml")) || hasPatchedSetup(ctx.paths)) {
    const dir = backUp(ctx.paths);
    if (dir !== null) ctx.say(`Your files from before are copied to ${dir}.`);
  }
  const registration = await undoRegistration(ctx);
  const patched = registration.interrupted ? { lines: [], failed: true } : removePatched(ctx);
  // Only once stock Codex is back.
  const copy = patched.failed ? { lines: [], failed: false } : await removeDaemonCopy(ctx);
  const lines = [...registration.lines, ...patched.lines, ...copy.lines];
  if (lines.length === 0) return { actions: ["Nothing to undo: cxstatusline is not installed."], code: 0 };
  return {
    actions: existsSync(ctx.paths.settingsFile) ? [...lines, `Your cxstatusline settings are kept in ${ctx.paths.settingsFile}.`] : lines,
    code: registration.failed || patched.failed || copy.failed ? 1 : 0,
  };
}
