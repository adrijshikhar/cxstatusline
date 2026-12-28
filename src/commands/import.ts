/**
 * `cxstatusline import`: takes over a layout, from the documentation's "Your footer" page or a file.
 * It shows the footer and asks first, and keeps the settings from before for `--undo`.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { writeFileAtomic } from "../atomic";
import { escapeControlCharacters } from "../utils/control-characters";
import { parseSettings, saveSettings, writeSettingsText } from "../utils/config";
import { exportShort, previewImport, type ImportPreview } from "../utils/presets";
import { PREVIEW_CONTEXT } from "../utils/preview-context";
import { renderStatusLines } from "../utils/renderer";
import { DEFAULT_SETTINGS } from "../types/Settings";

export interface ImportDeps {
  readonly settingsFile: string;
  readonly isTTY: boolean;
  readonly terminalWidth: number | null;
  stdin(): string;
  say(line: string): void;
  ask(question: string): Promise<boolean>;
}

const LARGEST_BYTES = 1_000_000;
const previousOf = (file: string): string => `${file}.previous`;

/** The layout itself, a file, or "-" for standard input. */
function textOf(source: string, stdin: () => string): string {
  if (source === "-") {
    const text = stdin();
    if (Buffer.byteLength(text, "utf8") > LARGEST_BYTES) throw new Error("The input is larger than 1 MB.");
    return text;
  }
  if (source.trimStart().startsWith("{")) return source;
  if (!existsSync(source)) throw new Error(`There is no file ${source}.`);
  if (!statSync(source).isFile()) throw new Error(`${source} is not a file.`);
  if (statSync(source).size > LARGEST_BYTES) throw new Error("The file is larger than 1 MB.");
  return readFileSync(source, "utf8");
}

function read(source: string, stdin: () => string): ImportPreview {
  const text = textOf(source, stdin);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("This is not valid JSON. Copy the whole command, with its quotes.");
  }
  const preview = previewImport(raw);
  if (preview.settings.lines.every((line) => line.length === 0)) throw new Error("This layout is empty.");
  return preview;
}

const modeOf = (file: string): number => (existsSync(file) ? statSync(file).mode & 0o777 : 0o666);
const usual = (): string => JSON.stringify(DEFAULT_SETTINGS, null, 2);

/**
 * Puts `next` in the place of the settings, and `now` beside them for `--undo`. `now` is written first, and takes the place
 * of an older one last, so that a full disk in between loses neither.
 */
async function exchange(file: string, now: string, next: () => Promise<void>, permissions: number): Promise<void> {
  // A name of its own per run; the atomic write replaces a link in its place instead of following it.
  const waiting = `${previousOf(file)}.${process.pid}.${randomBytes(4).toString("hex")}.new`;
  writeFileAtomic(waiting, now, { mode: permissions });
  try {
    await next();
  } catch (error) {
    rmSync(waiting, { force: true });
    throw error;
  }
  renameSync(waiting, previousOf(file));
}

/** `yes` skips the question, except for a layout that runs commands. */
export async function runImport(source: string, yes: boolean, deps: ImportDeps): Promise<0 | 1> {
  let preview: ImportPreview;
  try {
    preview = read(source, deps.stdin);
  } catch (error) {
    deps.say(escapeControlCharacters(error instanceof Error ? error.message : String(error)));
    return 1;
  }
  const { settings, omittedTypes } = preview;
  for (const row of renderStatusLines(settings, { ...PREVIEW_CONTEXT, isPreview: true, terminalWidth: deps.terminalWidth })) deps.say(row);
  if (omittedTypes.length > 0) deps.say(`Left out, because this version does not have them: ${escapeControlCharacters(omittedTypes.join(", "))}`);
  const commands = settings.lines.flat().filter(({ type }) => type === "custom-command").map(({ commandPath }) => commandPath ?? "(no command)");
  if (commands.length > 0) {
    deps.say("This footer runs commands on your computer:");
    for (const command of commands) deps.say(`  ${escapeControlCharacters(command)}`);
  }

  const { settingsFile } = deps;
  const before = existsSync(settingsFile) ? readFileSync(settingsFile, "utf8") : usual();
  const current = parseSettings(before);
  if (existsSync(settingsFile) && !current.error && exportShort(current.settings) === exportShort(settings)) {
    // Saving it again would take the place of the one to go back to.
    deps.say("You already have this footer. Nothing was changed.");
    return 0;
  }

  if (!yes || commands.length > 0) {
    if (!deps.isTTY) {
      deps.say(commands.length > 0 ? "Nothing was changed. A footer that runs commands needs your yes in a terminal." : "Nothing was changed. Run this in a terminal, or add -y.");
      return 1;
    }
    if (!(await deps.ask("Use this footer? Your current one is saved first."))) {
      deps.say("Nothing was changed.");
      return 0;
    }
  }

  await exchange(settingsFile, before, () => saveSettings(settingsFile, settings), modeOf(settingsFile));
  deps.say("Done. A running Codex shows it within a second or two. Not turned on yet? Run `cxstatusline install`.");
  deps.say("To go back: cxstatusline import --undo");
  return 0;
}

/** Swaps the settings with those from before, so a second time goes forward again. */
export async function undoImport({ settingsFile, say }: Pick<ImportDeps, "settingsFile" | "say">): Promise<0 | 1> {
  const previous = previousOf(settingsFile);
  if (!existsSync(previous)) {
    say("There is no earlier footer to go back to.");
    return 1;
  }
  const now = existsSync(settingsFile) ? readFileSync(settingsFile, "utf8") : usual();
  const next = readFileSync(previous, "utf8");
  // What one of the two kept private stays private in both.
  const permissions = modeOf(settingsFile) & modeOf(previous);
  await exchange(settingsFile, now, () => writeSettingsText(settingsFile, next, permissions), permissions);
  say("Your footer from before is back. The same command again takes the other one.");
  return 0;
}
