/**
 * A row as Codex puts it on the screen. Neighbours with the same background are one part. The letters never get
 * smaller: parts keep their width from the left, and one without enough room ends in an ellipsis after a whole word.
 */
import { FLEX_MARKER, parseSgr, type Run } from "../../../src/native/sgr";
import { getVisibleWidth } from "../../../src/utils/ansi";

export type Block = { readonly runs: readonly Run[]; readonly background?: string };
/** A spacer takes all the room that is left: a flex separator. */
export type Part = Block | "spacer";

const ELLIPSIS = "…";
const segmenter = new Intl.Segmenter();
const widthOf = (part: Part): number => (part === "spacer" ? 0 : part.runs.reduce((sum, { text }) => sum + getVisibleWidth(text), 0));

function blocksOf(runs: readonly Run[]): Block[] {
  const blocks: Block[] = [];
  for (const run of runs) {
    const last = blocks.at(-1);
    if (last && last.background === run.style.bg) blocks[blocks.length - 1] = { ...last, runs: [...last.runs, run] };
    else blocks.push({ runs: [run], ...(run.style.bg && { background: run.style.bg }) });
  }
  return blocks;
}

export function partsOf(row: string): Part[] {
  const stretches: Run[][] = [[]];
  for (const { text, style } of parseSgr(row)) {
    text.split(FLEX_MARKER).forEach((piece, index) => {
      if (index > 0) stretches.push([]);
      if (piece) stretches.at(-1)!.push({ text: piece, style });
    });
  }
  return stretches.flatMap((runs, index): Part[] => (index > 0 ? ["spacer", ...blocksOf(runs)] : blocksOf(runs)));
}

/** The start of `text` for `columns`, without the ellipsis: whole words, or characters when not even one word fits. */
function startOf(text: string, columns: number): string {
  let start = "";
  let words = "";
  for (const { segment } of segmenter.segment(text)) {
    if (/[\s-]$/.test(start) && /[\p{L}\p{N}]/u.test(start)) {
      if (getVisibleWidth(start) <= columns) words = start;
      else if (getVisibleWidth(start.trimEnd()) <= columns) words = start.trimEnd();
    }
    if (getVisibleWidth(start.trimEnd()) > columns) break;
    start += segment;
  }
  if (words) return words;
  const characters = Array.from(segmenter.segment(start), ({ segment }) => segment);
  while (characters.length > 0 && getVisibleWidth(characters.join("")) > columns) characters.pop();
  return characters.join("");
}

/** The letters of a row, without the space and the symbols around them. */
export const textOf = (parts: readonly Part[]): string => parts.map(lettersOf).join("").replace(/^[\s\uE0B0-\uE0BF]+|[\s\uE0B0-\uE0BF]+$/gu, "");
const lettersOf = (part: Part): string => (part === "spacer" ? "" : part.runs.map(({ text }) => text).join(""));

export interface Spot { readonly from: number; readonly to: number }
/**
 * Where these texts stand in the row, in columns, one after the other. Undefined is one that is not there: it is empty,
 * or cxstatusline itself has already cut the row before it.
 */
export function spotsOf(parts: readonly Part[], texts: readonly string[], columns: number): (Spot | undefined)[] {
  const row = parts.map(lettersOf).join("");
  const spacers = parts.flatMap((part, i) => (part === "spacer" ? [parts.slice(0, i).reduce((sum, before) => sum + widthOf(before), 0)] : []));
  const room = spacers.length > 0 ? Math.max(0, columns - getVisibleWidth(row)) / spacers.length : 0;
  let after = 0;
  return texts.map((text) => {
    const start = text ? row.indexOf(text, after) : -1;
    if (start < 0) return undefined;
    after = start + text.length;
    const before = getVisibleWidth(row.slice(0, start));
    const from = before + spacers.filter((spacer) => spacer <= before).length * room;
    return { from, to: from + getVisibleWidth(text) };
  });
}

/** The column where the ellipsis stands, or none. */
export function cutAt(parts: readonly Part[], shown: readonly Part[]): number {
  const first = parts.findIndex((part, i) => shown[i] === undefined || widthOf(shown[i]) < widthOf(part) || JSON.stringify(shown[i]) !== JSON.stringify(part));
  // After the ellipsis there can be empty room, where a whole word did not fit.
  const until = (part: Part, i: number): number => (i === first ? getVisibleWidth(lettersOf(part).trimEnd()) : widthOf(part));
  return first < 0 ? Infinity : shown.slice(0, first + 1).reduce((sum, part, i) => sum + until(part, i), 0);
}

function cutTo(block: Block, columns: number): Block {
  let left = startOf(block.runs.map(({ text }) => text).join(""), columns - 1).length;
  const runs: Run[] = [];
  let style = block.runs[0]!.style;
  for (const run of block.runs) {
    style = run.style;
    if (left <= 0) break;
    const text = run.text.slice(0, left);
    runs.push({ ...run, text });
    left -= text.length;
    if (text.length < run.text.length) break;
  }
  // The part keeps the room it was given, also where a word did not fit any more.
  const cut = { ...block, runs: [...runs, { text: ELLIPSIS, style }] };
  return { ...cut, runs: [...runs, { text: ELLIPSIS.padEnd(1 + columns - widthOf(cut)), style }] };
}

export function fit(parts: readonly Part[], columns: number): Part[] {
  if (parts.reduce((sum, part) => sum + widthOf(part), 0) <= columns) return [...parts];
  let room = columns;
  let later = parts.filter((part) => part !== "spacer").length;
  return parts.flatMap((part): Part[] => {
    if (part === "spacer") return [part];
    later--;
    if (room < 1) return [];
    // One column stays free for each part after this one.
    const width = Math.max(1, Math.min(widthOf(part), room - later));
    room -= width;
    return [width < widthOf(part) ? cutTo(part, width) : part];
  });
}
