import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { FLEX_MARKER, type Run } from "../../../src/native/sgr";
import type { RenderContext } from "../../../src/types/RenderContext";
import type { Settings } from "../../../src/types/Settings";
import { renderStatusLines } from "../../../src/utils/renderer";
import { fit, partsOf, type Part } from "./codex-rows";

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
const UNKNOWN_WIDTH = 120;
/** The characters `.fr-ruler` is wide. */
const RULER = 50;
/** Codex keeps this much of the terminal free at the left. */
export const MARGIN = 2;

const colorOf = (color: string | undefined): string | undefined => (color ? COLORS[color] ?? color : undefined);

function Piece({ text, style: { fg, bold, dim, italic, underline } }: Run): ReactNode {
  const style: CSSProperties = {
    color: colorOf(fg), fontWeight: bold && 700, opacity: dim && 0.6, fontStyle: italic && "italic", textDecoration: underline && "underline",
  };
  return text.split(/([\uE0B0-\uE0BF])/).filter(Boolean).map((piece, i) => (
    SHAPES[piece]
      ? <span key={i} className="fr-shape" style={style}><i style={{ clipPath: SHAPES[piece] }} /></span>
      : <span key={i} style={style}>{piece}</span>
  ));
}

function PartOfRow({ part }: { part: Part }): ReactNode {
  if (part === "spacer") return <span className="fr-spacer" />;
  return <span className="fr-block" style={{ background: colorOf(part.background) }}>{part.runs.map((run, i) => <Piece key={i} {...run} />)}</span>;
}

/** How many characters fit into a row, or undefined until the page has been measured. */
function useColumns(row: RefObject<HTMLElement | null>, ruler: RefObject<HTMLElement | null>, keepFree: number): { all: number; last: number } | undefined {
  const [columns, setColumns] = useState<{ all: number; last: number }>();
  useLayoutEffect(() => {
    const measure = (): void => {
      const character = ruler.current!.getBoundingClientRect().width / RULER;
      if (character === 0) return;
      const fitting = (width: number): number => Math.max(0, Math.floor(width / character + 0.01));
      const { width } = row.current!.getBoundingClientRect();
      const next = { all: fitting(width), last: fitting(width - keepFree) };
      setColumns((now) => (now?.all === next.all && now.last === next.last ? now : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row.current!);
    return () => observer.disconnect();
  }, [keepFree]);
  return columns;
}

/** cxstatusline looks the width up for these layouts only; with the others Codex lays the row out itself. */
const needsWidth = ({ flexMode, lines }: Settings): boolean => flexMode !== "full" || lines.flat().some(({ type }) => type === "terminal-width");

export const isEmpty = ({ lines }: Settings): boolean => lines.every((row) => row.length === 0);

/**
 * The footer as Codex draws it in a terminal as wide as this box, or `whole`. `about` gets the width when something was
 * cut. `keepFree` is the room in pixels at the end of the last row that something else covers.
 */
export function FooterRows({ settings, context, whole, keepFree = 0, about }: { settings: Settings; context: RenderContext; whole?: boolean; keepFree?: number; about?: (columns: number) => ReactNode }): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLSpanElement>(null);
  const columns = useColumns(box, ruler, keepFree);
  const drawn = (width: number): Part[][] =>
    renderStatusLines(settings, { ...context, terminalWidth: needsWidth(settings) ? width + MARGIN : null, flexMarker: FLEX_MARKER }).map(partsOf);
  const all = drawn(columns?.all ?? UNKNOWN_WIDTH);
  // A row whose free space cxstatusline shares out itself has to know that it gets less room.
  const spread = needsWidth(settings) && settings.lines.flat().some(({ type }) => type === "flex-separator");
  const rows = columns && columns.last < columns.all && spread ? [...all.slice(0, -1), ...drawn(columns.last).slice(-1)] : all;
  const shown = columns === undefined || whole ? rows : rows.map((parts, i) => fit(parts, i === rows.length - 1 ? columns.last : columns.all));
  const isCut = JSON.stringify(shown) !== JSON.stringify(rows);
  return (
    <>
      <div className="fr">
        <div className="fr-rows" ref={box}>
          <span className="fr-ruler" ref={ruler} />
          {shown.map((parts, i) => <span className="fr-row" key={i} style={i === shown.length - 1 && keepFree > 0 ? { marginInlineEnd: keepFree } : undefined}>{parts.map((part, j) => <PartOfRow key={j} part={part} />)}</span>)}
        </div>
      </div>
      {isCut && columns !== undefined && about?.(columns.all + MARGIN)}
    </>
  );
}

export const FooterNote = ({ children }: { children: ReactNode }): ReactNode => <div className="fr"><span className="fr-note">{children}</span></div>;
