/**
 * `cxstatusline import`: takes over a layout, from the documentation's "Your footer" page or a file.
 * It shows the footer and asks first, and keeps the settings from before for `--undo`.
 */
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { writeFileAtomic } from "../atomic";
import { escapeControlCharacters } from "../utils/control-characters";
import { parseSettings, saveSettings } from "../utils/config";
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
  if (source === "-") return stdin();
  if (source.trimStart().startsWith("{")) return source;
  if (!existsSync(source)) throw new Error(`There is no file ${source}.`);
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

const modeOf = (file: string): { mode: number } | undefined => (existsSync(file) ? { mode: statSync(file).mode & 0o777 } : undefined);

/** `yes` skips the question, except for a layout that runs commands. */
export async function runImport(source: string, yes: boolean, deps: ImportDeps): Promise<0 | 1> {
  let preview: ImportPreview;
  try {
    preview = read(source, deps.stdin);
  } catch (error) {
    deps.say(error instanceof Error ? error.message : String(error));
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
  const before = existsSync(settingsFile) ? readFileSync(settingsFile, "utf8") : JSON.stringify(DEFAULT_SETTINGS, null, 2);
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

  writeFileAtomic(previousOf(settingsFile), before, modeOf(settingsFile));
  await saveSettings(settingsFile, settings);
  deps.say("Done. A running Codex shows it within a second or two. Not turned on yet? Run `cxstatusline install`.");
  deps.say("To go back: cxstatusline import --undo");
  return 0;
}

/** Swaps the settings with those from before, so a second time goes forward again. */
export function undoImport({ settingsFile, say }: Pick<ImportDeps, "settingsFile" | "say">): 0 | 1 {
  const previous = previousOf(settingsFile);
  if (!existsSync(previous)) {
    say("There is no earlier footer to go back to.");
    return 1;
  }
  // The file behind a link, so that the link stays.
  const target = existsSync(settingsFile) ? realpathSync(settingsFile) : settingsFile;
  const now = existsSync(target) ? readFileSync(target, "utf8") : JSON.stringify(DEFAULT_SETTINGS, null, 2);
  const mode = modeOf(target) ?? modeOf(previous);
  writeFileAtomic(target, readFileSync(previous, "utf8"), mode);
  writeFileAtomic(previous, now, mode);
  say("Your footer from before is back. The same command again takes the other one.");
  return 0;
}
