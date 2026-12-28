import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { FLEX_MARKER, type Run } from "../../../src/native/sgr";
import type { RenderContext } from "../../../src/types/RenderContext";
import type { Settings } from "../../../src/types/Settings";
import type { WidgetItem } from "../../../src/types/Widget";
import { getVisibleWidth } from "../../../src/utils/ansi";
import { renderStatusLines } from "../../../src/utils/renderer";
import { cutAt, fit, partsOf, spotsOf, textOf, type Part } from "./codex-rows";
import { ROWS, widgetsOf } from "./your-footer";

/** What the names mean in the docs' terminal. In Codex the reader's own terminal decides. */
const COLORS: Record<string, string> = {
  black: "#1b2430", red: "#e06c75", green: "#98c379", yellow: "#e5c07b", blue: "#61afef", magenta: "#c678dd", cyan: "#56b6c2", white: "#cdd9e5",
};
/** Powerline's symbols are drawn, because a reader may not have a font with them. */
const SHAPES: Record<string, string> = {
  "\uE0B0": "polygon(0 0,100% 50%,0 100%)", "\uE0B2": "polygon(100% 0,0 50%,100% 100%)",
  "\uE0B4": "ellipse(100% 50% at 0 50%)", "\uE0B6": "ellipse(100% 50% at 100% 50%)",
  "\uE0B8": "polygon(0 0,100% 100%,0 100%)", "\uE0BA": "polygon(100% 0,100% 100%,0 100%)",
  "\uE0BC": "polygon(0 0,100% 0,0 100%)", "\uE0BE": "polygon(0 0,100% 0,100% 100%)",
};
/** Before the page has been measured, and without JavaScript. */
export const UNKNOWN_WIDTH = 120;
/** The characters `.fr-ruler` is wide. */
const RULER = 50;
/** Codex keeps this much of the terminal free at the left. */
export const MARGIN = 2;

const colorOf = (color: string | undefined): string | undefined => (color ? COLORS[color] ?? color : undefined);

/** East Asian scripts, whose letters are two cells wide in a terminal and not in a browser. */
const WIDE = /^[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}]/u;
/** A run of wide letters, or of symbols. A mark stays with what it stands on. Other letters are left as they are. */
const BOXED = /((?:[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}]\p{M}*)+|(?:(?![\u2580-\u259F\p{L}\p{M}])[^\x00-\x7F]\p{M}*)+)/u;
/** Letters keep their size: only symbols are drawn smaller to fit their cells. */
function Piece({ text, style: { fg, bold, dim, italic, underline } }: Run): ReactNode {
  const style: CSSProperties = {
    color: colorOf(fg), fontWeight: bold && 700, opacity: dim && 0.6, fontStyle: italic && "italic", textDecoration: underline && "underline",
  };
  return text.split(/([\uE0B0-\uE0BF])/).filter(Boolean).map((piece, i) => (
    SHAPES[piece]
      ? <span key={i} className="fr-shape" style={style}><i style={{ clipPath: SHAPES[piece] }} /></span>
      : <span key={i} style={style}>{piece.split(BOXED).map((letters, j) => (j % 2 ? <span key={j} className={WIDE.test(letters) ? "fr-wide" : "fr-cells"} style={{ "--cells": getVisibleWidth(letters) } as CSSProperties}>{letters}</span> : letters))}</span>
  ));
}

export function PartOfRow({ part }: { part: Part }): ReactNode {
  if (part === "spacer") return <span className="fr-spacer" />;
  return <span className="fr-block" style={{ background: colorOf(part.background) }}>{part.runs.map((run, i) => <Piece key={i} {...run} />)}</span>;
}

/** How many characters fit into a row, or undefined until the page has been measured. */
export function useColumns(row: RefObject<HTMLElement | null>, ruler: RefObject<HTMLElement | null>): number | undefined {
  const [columns, setColumns] = useState<number>();
  useLayoutEffect(() => {
    const measure = (): void => {
      const character = ruler.current!.getBoundingClientRect().width / RULER;
      if (character > 0) setColumns(Math.floor(row.current!.getBoundingClientRect().width / character + 0.01));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row.current!);
    return () => observer.disconnect();
  }, []);
  return columns;
}

/** cxstatusline looks the width up for these layouts only; with the others Codex lays the row out itself. */
export const needsWidth = ({ flexMode, lines }: Settings): boolean => flexMode !== "full" || lines.flat().some(({ type }) => type === "terminal-width");

export const isEmpty = ({ lines }: Settings): boolean => lines.every((row) => row.length === 0);

const LAST: WidgetItem = { id: "last", type: "custom-text", customText: "last" };
/** The rows of the layout that show something. A row that shows nothing is left out, so only the last one is drawn. */
export function visibleRows(settings: Settings, context: RenderContext): number[] {
  const terminalWidth = needsWidth(settings) ? context.terminalWidth ?? UNKNOWN_WIDTH : null;
  return settings.lines.flatMap((row, i) => (row.length > 0 && renderStatusLines({ ...settings, lines: [row, [LAST]] }, { ...context, terminalWidth }).length === 2 ? [i] : []));
}

/**
 * The footer as Codex draws it in a terminal as wide as this box, or `whole`. `about` gets the width when something was
 * cut. `only` is one of the rows that are drawn: its colors can depend on the rows before it.
 */
export function FooterRows({ settings, context, whole, only, about }: { settings: Settings; context: RenderContext; whole?: boolean; only?: number; about?: (columns: number) => ReactNode }): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLSpanElement>(null);
  const columns = useColumns(box, ruler);
  // A sample that is shown whole stands in a small box, not in a terminal.
  const terminalWidth = needsWidth(settings) ? ((!whole && columns) || UNKNOWN_WIDTH) + MARGIN : null;
  const rows = renderStatusLines(settings, { ...context, terminalWidth, flexMarker: FLEX_MARKER }).map(partsOf).filter((_, i) => only === undefined || i === only);
  const shown = columns === undefined || whole ? rows : rows.map((parts) => fit(parts, columns));
  const isCut = JSON.stringify(shown) !== JSON.stringify(rows);
  return (
    <>
      <div className="fr">
        <div className="fr-rows" ref={box}>
          <span className="fr-ruler" ref={ruler} />
          {shown.map((parts, i) => <span className="fr-row" key={i}>{parts.map((part, j) => <PartOfRow key={j} part={part} />)}</span>)}
        </div>
      </div>
      {isCut && columns !== undefined && about?.(columns + MARGIN)}
    </>
  );
}

interface Drawing { readonly parts: readonly Part[]; readonly shown: readonly Part[]; readonly cut: number }
interface Seen { readonly item: WidgetItem; readonly left: number; readonly width: number }
interface Hidden { readonly item: WidgetItem; readonly parts: readonly Part[] }

/** With less than this left of it, a widget is easier to choose below its row. */
const ENOUGH_COLUMNS = 6;
/** "…" and a space, before the first widget that was cut off. */
const MORE_COLUMNS = 3;

/** The rows as Codex draws them, which widget is where in them, and which are cut off. */
export function drawingsOf(settings: Settings, context: RenderContext, columns: number | undefined, requireWhole = false) {
  const width = columns ?? UNKNOWN_WIDTH;
  const terminalWidth = needsWidth(settings) ? width + MARGIN : null;
  const draw = (some: Settings): Part[][] => renderStatusLines(some, { ...context, terminalWidth, flexMarker: FLEX_MARKER }).map(partsOf);
  const visible = visibleRows(settings, context);
  const drawn = draw(settings);
  return Array.from({ length: ROWS }, (_, row): { drawing: Drawing | undefined; seen: Seen[]; hidden: Hidden[] } => {
    const items = widgetsOf(settings.lines[row] ?? []);
    const parts = visible.includes(row) ? drawn[visible.indexOf(row)] : undefined;
    const alone = items.map((item) => {
      const only = { ...settings, lines: [[item]] };
      return visibleRows(only, context).length > 0 ? draw(only)[0]! : [];
    });
    if (!parts) return { drawing: undefined, seen: [], hidden: items.map((item, i) => ({ item, parts: alone[i]! })) };
    const shown = fit(parts, width);
    const cut = cutAt(parts, shown);
    const spots = spotsOf(parts, alone.map(textOf), width);
    const isSeen = items.map((_, i) => spots[i] !== undefined && (spots[i].to <= cut || (!requireWhole && spots[i].from < cut - ENOUGH_COLUMNS)));
    return {
      drawing: { parts, shown, cut },
      seen: items.flatMap((item, i) => (isSeen[i] ? [{ item, left: spots[i]!.from, width: Math.min(spots[i]!.to, cut) - spots[i]!.from }] : [])),
      hidden: items.flatMap((item, i) => (isSeen[i] ? [] : [{ item, parts: fit(alone[i]!, width - MORE_COLUMNS) }])),
    };
  });
}

export const FooterNote = ({ children }: { children: ReactNode }): ReactNode => <div className="fr"><span className="fr-note">{children}</span></div>;
