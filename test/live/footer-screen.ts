/**
 * The footer as Codex should draw a tree of ours, to hold against what is on the screen: each row
 * on one line under the composer, spacers sharing the free cells, and every cell in its colours.
 */
import type { UiNode } from "../../src/native/tree";
import { getVisibleWidth } from "../../src/utils/ansi";
import type { Cell, View } from "./harness";

/** Codex indents its footer by this much. */
const INDENT = 2;

type Glyph = Cell;
/** A row's text in the parts between its spacers. */
type Row = readonly (readonly Glyph[])[];

const segmenter = new Intl.Segmenter();

function glyphs(node: UiNode, fg: string | null, bg: string | null): Glyph[] {
  if (typeof node === "string") {
    return Array.from(segmenter.segment(node), ({ segment }) => ({ char: segment, fg, bg }));
  }
  const color = (node.props?.color as string | undefined) ?? fg;
  const background = (node.props?.background as string | undefined) ?? bg;
  return (node.children ?? []).flatMap((child) => glyphs(child, color, background));
}

export function rowsOf(tree: UiNode): Row[] {
  if (typeof tree === "string") return [[glyphs(tree, null, null)]];
  return (tree.children ?? []).map((row) => {
    const parts: Glyph[][] = [[]];
    for (const child of typeof row === "string" ? [row] : (row.children ?? [])) {
      if (typeof child !== "string" && child.type === "spacer") parts.push([]);
      else parts.at(-1)!.push(...glyphs(child, null, null));
    }
    return parts;
  });
}

const spelled = (glyphs: readonly Glyph[]): string => glyphs.map((glyph) => glyph.char).join("");
const widthOf = (row: Row): number => row.reduce((sum, part) => sum + getVisibleWidth(spelled(part)), 0);

/** The tree's text, a line for each row, without the space its spacers would take. */
export const textOf = (tree: UiNode): string => rowsOf(tree).map((row) => row.map(spelled).join("")).join("\n");

/** A row that fits, with the free cells shared between its spacers as Codex rounds them. */
function placed(row: Row, room: number): Glyph[] {
  const spare = room - widthOf(row);
  const count = row.length - 1;
  const at = (i: number): number => Math.floor((i * spare + Math.floor(count / 2)) / count);
  const blank: Glyph = { char: " ", fg: null, bg: null };
  return row.flatMap((part, i) => (i ? [...Array<Glyph>(at(i) - at(i - 1)).fill(blank), ...part] : [...part]));
}

/** The lines between the composer and Codex's own line, which is last and says what it likes. */
export function footerLines(screen: string): string[] {
  const lines = screen.split("\n");
  const rule = lines.reduce((found, line, i) => (/^─+$/.test(line) ? i : found), -1);
  const under = lines.slice(rule + 1);
  // The composer is one rule above the prompt and one below it.
  return rule < 0 ? [] : under.filter((line) => line.trim() !== "").slice(0, -1);
}

const inOrder = (shown: string, whole: string): boolean => {
  let from = 0;
  return Array.from(shown).every((char) => (from = whole.indexOf(char, from) + 1) > 0);
};

/** What a cut line shows before its first ellipsis, which is the row's own start. */
const uncut = (line: string): string => line.slice(INDENT).split("…")[0]!;

/** Why the line is not this row cut at the right edge, or undefined when it is. */
function cutProblem(line: string, row: Row, room: number): string | undefined {
  const whole = row.map(spelled).join("");
  const shown = line.slice(INDENT);
  if (!shown.includes("…")) return "too wide for the terminal, yet shows no ellipsis";
  const spare = room - getVisibleWidth(shown);
  if (spare < 0) return "wider than the room there is";
  if (!whole.startsWith(uncut(line))) return "does not start as the row does";
  // Codex cuts between words, so it may leave cells free, but fewer than the next word would take.
  const next = whole.slice(uncut(line).trimEnd().length).trimStart().split(/\s/)[0]!;
  if (spare >= getVisibleWidth(next)) return `cut with ${spare} cells free, where "${next}" would fit`;
  return inOrder(shown.replace(/…|\s/g, ""), whole) ? undefined : "shows text the row does not have";
}

/** Why the screen does not show this tree, or undefined when it does. Text only. */
export function textProblem(screen: string, tree: UiNode | undefined, columns: number): string | undefined {
  if (tree === undefined) return "the provider has not answered";
  const rows = rowsOf(tree);
  const lines = footerLines(screen);
  if (lines.length !== rows.length) return `${rows.length} rows are on ${lines.length} lines:\n${lines.join("\n")}`;
  const room = columns - INDENT;
  const problems = rows.flatMap((row, i) => {
    const line = lines[i]!;
    if (widthOf(row) > room) {
      const problem = cutProblem(line, row, room);
      return problem ? [`row ${i + 1} ${problem}: ${line}`] : [];
    }
    const wanted = `${" ".repeat(INDENT)}${spelled(placed(row, room))}`.trimEnd();
    // ConPTY can paint unused cells as literal spaces. The expected text already
    // omits them. colorProblems still checks their backgrounds to the right edge.
    const shown = process.platform === "win32" ? line.trimEnd() : line;
    return shown === wanted ? [] : [`row ${i + 1}\n  shown  ${line}\n  wanted ${wanted}`];
  });
  return problems.length > 0 ? problems.join("\n") : undefined;
}

/** The cells of each footer line, found on the screen by their text. */
export function footerCells(view: View, screen: string): (readonly Cell[])[] {
  const lines = screen.split("\n");
  const wanted = footerLines(screen);
  return wanted.map((line) => view.rows[lines.lastIndexOf(line)]!);
}

const paints = (glyph: Glyph): boolean => glyph.char.trim() !== "";

/** The cells a row should have: to the terminal's edge, or to the ellipsis of a row that is cut. */
function expectedCells(row: Row, line: string, room: number): Glyph[] {
  if (widthOf(row) > room) return row.flat().slice(0, Array.from(segmenter.segment(uncut(line))).length);
  const shown = placed(row, room);
  const rest = room - getVisibleWidth(spelled(shown));
  return [...shown, ...Array<Glyph>(rest).fill({ char: " ", fg: null, bg: null })];
}

/**
 * Cells whose colour is not the tree's. A background is the tree's or none; a foreground is only
 * compared where the tree names a `#rrggbb`, as the others are the terminal's own.
 */
export function colorProblems(view: View, screen: string, tree: UiNode, columns: number): string[] {
  const cells = footerCells(view, screen);
  const lines = footerLines(screen);
  return rowsOf(tree).flatMap((row, i) => {
    let column = INDENT;
    return expectedCells(row, lines[i]!, columns - INDENT).flatMap((glyph) => {
      const cell = cells[i]![column]!;
      const at = `row ${i + 1} column ${column} "${glyph.char}"`;
      column += getVisibleWidth(glyph.char);
      const problems: string[] = [];
      const bg = glyph.bg === null || glyph.bg.startsWith("#");
      if (bg && cell.bg !== glyph.bg) problems.push(`${at}: background ${cell.bg}, not ${glyph.bg}`);
      if (glyph.fg?.startsWith("#") && paints(glyph) && cell.fg !== glyph.fg) problems.push(`${at}: colour ${cell.fg}, not ${glyph.fg}`);
      return problems;
    });
  });
}
