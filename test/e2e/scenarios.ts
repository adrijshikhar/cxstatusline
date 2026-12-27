/**
 * One row for each feature of the editor: what is typed, what then is in settings.json, and what the
 * footer shows.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { UiNode } from "../../src/native/tree";
import { buildPrograms, type ChangeSnapshot, type Editor, type Home, readFooter, removePrograms, settingsFile, type Shown, withEditor, withHome } from "./programs";

/** The keys, and what they put on the screen. */
export type Step = readonly [keys: string, shows: Shown];

export interface Scenario {
  readonly feature: string;
  /** The settings the editor opens with, where they are not `BASE`. */
  readonly start: object;
  readonly steps: readonly Step[];
  /** What settings.json has afterwards that `start` had not. */
  readonly saved: object;
  /** The footer's rows, with `<->` for a spacer. */
  readonly footer?: readonly (string | RegExp)[];
  /** The same with the style of each stretch before it, as in `[red on blue bold]text`. */
  readonly styled?: readonly string[];
  /** Changes what Codex sends with a read. */
  readonly codex?: ChangeSnapshot;
  /** Programs on the PATH, by name, as shell scripts. */
  readonly programs?: Readonly<Record<string, string>>;
  /** Prepares the home, whose project is a Git repository on `main`. */
  readonly before?: (home: Home) => void;
  readonly terminal?: { readonly columns: number; readonly rows: number };
  /** Checks what else the run left in the home. */
  readonly after?: (home: Home) => void;
  /** Passes the screen that makes React complain of `TOO_DEEP`: a known bug, which has a test of its own. */
  readonly complains?: true;
}

export const UP = "\x1b[A";
export const DOWN = "\x1b[B";
export const RIGHT = "\x1b[C";
export const LEFT = "\x1b[D";
export const CTRL_RIGHT = "\x1b[1;5C";
export const CTRL_LEFT = "\x1b[1;5D";
export const ENTER = "\r";
export const ESC = "\x1b";
export const TAB = "\t";
export const SHIFT_TAB = "\x1b[Z";
export const BACKSPACE = "\x7f";
export const DELETE = "\x1b[3~";
export const CTRL_S = "\x13";
export const CTRL_C = "\x03";

/** Every setting as the editor writes it when nobody has touched it. */
export const BASE = {
  version: 3,
  flexMode: "full",
  compactThreshold: 60,
  colorLevel: 2,
  defaultPaddingSide: "both",
  inheritSeparatorColors: false,
  globalBold: false,
  terminalWidthCacheTtlSeconds: 5,
  minimalistMode: false,
  powerline: {
    enabled: false,
    separators: ["\uE0B0"],
    separatorInvertBackground: [false],
    startCaps: [],
    endCaps: [],
    autoAlign: false,
    continueThemeAcrossLines: false,
  },
};

/** The id of a widget the editor made: a new UUID each time. */
export const NEW = "(new)";

export const text = (customText: string, more: object = {}): object => ({ id: customText, type: "custom-text", customText, ...more });
export const widget = (type: string, more: object = {}): object => ({ id: type, type, ...more });
export const bar = (more: object = {}): object => ({ id: "bar", type: "separator", character: "|", ...more });

/** Types `word` key by key, a space along with what follows it: at the end of a line it cannot be seen. */
export const typing = (label: string, word: string): Step[] =>
  Array.from(word.matchAll(/ *[^ ]/g), ({ 0: keys, index }): Step => [keys, `${label}${word.slice(0, index + keys.length)}`]);

const MENU = [
  "Edit up to three status-line rows and their widgets.",
  "Set widget foreground, background, bold, and dim styling.",
  "Toggle Powerline rendering and its existing themes.",
  "Set padding, separators, and global display overrides.",
  "Set how much of the row's width the footer uses.",
  "Write the current in-memory configuration to a JSON file.",
  "Replace the in-memory configuration from a valid v2 JSON file.",
  "Atomically save the current configuration, then exit.",
  "Discard this TUI session without writing settings.json.",
];
const ENTRIES = ["Lines", "Colors", "Powerline", "Global Overrides", "Terminal Width", "Export", "Import", "Save & Exit", "Exit Without Saving"] as const;

/** From the top of the main menu down to `entry`, and in. */
export const open = (entry: (typeof ENTRIES)[number], shows: string): Step[] => {
  const at = ENTRIES.indexOf(entry);
  return [...MENU.slice(1, at + 1).map((description): Step => [DOWN, description]), [ENTER, shows]];
};
/** The editor of the first row. */
export const ROW: readonly Step[] = [...open("Lines", "Edit Lines"), [ENTER, "Edit Line 1"]];
export const COLORS: readonly Step[] = [...open("Colors", "Edit Colors"), [ENTER, "Colors — Line 1"]];

type Style = Readonly<Record<string, unknown>>;

function stretches(node: UiNode, background?: unknown): { style: string; text: string }[] {
  if (typeof node === "string") return [{ style: "", text: node }];
  const props: Style = node.props ?? {};
  const behind = props.background ?? background;
  if (node.type !== "text" || !("preserveWhitespace" in props)) return (node.children ?? []).flatMap((child) => stretches(child, behind));
  const words = [props.color, behind && `on ${behind}`, props.weight, props.italic && "italic", props.underline && "underline"];
  return [{ style: words.filter(Boolean).join(" "), text: (node.children ?? []).join("") }];
}

const rowsOf = (tree: UiNode, write: (part: { style: string; text: string }) => string): string[] =>
  (typeof tree === "string" ? [tree] : tree.children ?? []).map((row) =>
    (typeof row === "string" ? [row] : row.children ?? [])
      .map((child) => (typeof child !== "string" && child.type === "spacer" ? "<->" : stretches(child).map(write).join("")))
      .join(""));

export const footerText = (tree: UiNode): string[] => rowsOf(tree, (part) => part.text);
export const footerStyled = (tree: UiNode): string[] => rowsOf(tree, (part) => (part.style ? `[${part.style}]${part.text}` : part.text));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** settings.json, with the ids the editor made up replaced by `NEW`. In a row they must differ: React tells widgets by them. */
export function readSettings(home: Home): any {
  const saved = readFileSync(settingsFile(home), "utf8");
  for (const row of JSON.parse(saved).lines) {
    const ids = row.map(({ id }: { id: string }) => id);
    expect(ids).toEqual([...new Set(ids)]);
  }
  return JSON.parse(saved, (key, value) => (key === "id" && UUID.test(value) ? NEW : value));
}

export function writeSettings(home: Home, content: string): void {
  mkdirSync(dirname(settingsFile(home)), { recursive: true });
  writeFileSync(settingsFile(home), content);
}

/**
 * Tokens that come in every other read, 2000 in and 1000 out for each second there was: Codex is idle
 * half of the time, so its speed while it works is twice that.
 */
export function halfIdle(): ChangeSnapshot {
  let started = 0;
  let seconds = 0;
  return async (snapshot, read) => {
    await Bun.sleep(250);
    started ||= performance.now();
    if (read % 2 === 1) seconds = (performance.now() - started) / 1000;
    Object.assign(snapshot.thread.usage.total, { total_input_tokens: Math.round(2000 * seconds), output_tokens: Math.round(1000 * seconds) });
  };
}

export const TOO_DEEP = "Maximum update depth";
/** React and Ink write their complaints on the screen, where the next frame hides them. Each is given once. */
export const complaints = (editor: Editor): string[] => [
  ...new Set(editor.output().match(/Maximum update depth|same key|unique "key"|Cannot update|Error: .*/g)),
];

/**
 * What a known bug of the product gives now, where `wanted` would be right. Red as soon as it gives
 * anything else: the bug is repaired, and `wanted` is then to be expected plainly, or something else broke.
 */
export function expectKnownBug<T>(given: T, { now, wanted }: { readonly now: T; readonly wanted: T }): void {
  if (Bun.deepEquals(given, wanted)) throw new Error(`repaired: expect ${JSON.stringify(wanted)} here, without expectKnownBug`);
  expect(given).toEqual(now);
}

export async function press(editor: Editor, steps: readonly Step[]): Promise<void> {
  for (const [keys, shows] of steps) await editor.press(keys, shows);
}

/** The footer that the settings in `home` give. */
export async function expectFooter(home: Home, { footer, styled, codex = () => {} }: Pick<Scenario, "footer" | "styled" | "codex">): Promise<void> {
  if (!footer && !styled) throw new Error("say what the footer shows");
  const compare = (tree: UiNode): void => {
    if (footer) expect(footerText(tree)).toEqual(footer.map((row) => (typeof row === "string" ? row : expect.stringMatching(row))));
    if (styled) expect(footerStyled(tree)).toEqual([...styled]);
  };
  const right = (tree: UiNode): boolean => {
    try {
      compare(tree);
      return true;
    } catch {
      return false;
    }
  };
  compare(await readFooter(home, codex, right));
}

/** Opens the editor on these settings, in a home of its own. */
export async function edit(start: object, use: (editor: Editor, home: Home) => Promise<void>): Promise<void> {
  await withHome({}, async (home) => {
    writeSettings(home, JSON.stringify({ ...BASE, ...start }));
    await withEditor(home, {}, (editor) => use(editor, home));
  });
}

async function play(scenario: Scenario): Promise<void> {
  const { start, steps, saved, programs = {}, terminal } = scenario;
  await withHome(programs, async (home) => {
    scenario.before?.(home);
    writeSettings(home, JSON.stringify({ ...BASE, ...start }));
    await withEditor(home, { ...terminal }, async (editor) => {
      await press(editor, steps);
      await editor.press(CTRL_S, "Configuration saved.");
      expect(complaints(editor).filter((complaint) => !scenario.complains || complaint !== TOO_DEEP)).toEqual([]);
    });
    expect(readSettings(home)).toEqual({ ...BASE, ...start, ...saved });
    await expectFooter(home, scenario);
    scenario.after?.(home);
  });
}

/** Call once in each file: builds the programs and removes them. */
export function usePrograms(): void {
  // The last of a file waits for all the others, on a machine that may be ten times slower.
  setDefaultTimeout(600_000);
  beforeAll(buildPrograms);
  afterAll(removePrograms);
}

export function check(group: string, scenarios: readonly Scenario[]): void {
  describe(group, () => {
    for (const scenario of scenarios) test.concurrent(scenario.feature, () => play(scenario));
  });
}
