/** The terminal's screen cell by cell, for what its text alone cannot show: the colours. */
import type { Terminal } from "@xterm/headless";

export interface Cell {
  /** Empty for the second column of a wide character. */
  readonly char: string;
  /** `#rrggbb`, `ansi:<n>` for a palette colour, or null for the terminal's own. */
  readonly fg: string | null;
  readonly bg: string | null;
}

export interface View {
  readonly rows: readonly (readonly Cell[])[];
}

function color(isDefault: boolean, isRgb: boolean, value: number): string | null {
  if (isDefault) return null;
  return isRgb ? `#${value.toString(16).padStart(6, "0")}` : `ansi:${value}`;
}

export function readView(term: Terminal): View {
  const buffer = term.buffer.active;
  const rows = Array.from({ length: term.rows }, (_, row) => {
    const line = buffer.getLine(buffer.viewportY + row);
    return Array.from({ length: term.cols }, (_, column): Cell => {
      const cell = line?.getCell(column);
      if (!cell) return { char: " ", fg: null, bg: null };
      return {
        char: cell.getWidth() === 0 ? "" : cell.getChars() || " ",
        fg: color(cell.isFgDefault(), cell.isFgRGB(), cell.getFgColor()),
        bg: color(cell.isBgDefault(), cell.isBgRGB(), cell.getBgColor()),
      };
    });
  });
  return { rows };
}
