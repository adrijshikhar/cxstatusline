import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from "lucide-react";
import { FLEX_MARKER } from "../../../src/native/sgr";
import type { RenderContext } from "../../../src/types/RenderContext";
import type { Settings } from "../../../src/types/Settings";
import type { WidgetItem } from "../../../src/types/Widget";
import { renderStatusLines } from "../../../src/utils/renderer";
import { getWidget } from "../../../src/utils/widgets";
import { cutAt, fit, partsOf, spotsOf, textOf, type Part } from "./codex-rows";
import { FooterRows, MARGIN, needsWidth, PartOfRow, UNKNOWN_WIDTH, useColumns, visibleRows } from "./Rows";
import { changeFooter, goBackTo, mark } from "./use-your-footer";
import type { Lifting, Place } from "./use-lift";
import { find, move, ROWS, widgetsOf } from "./your-footer";

const ARROWS: Record<string, readonly [row: number, column: number]> = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
const MOVES: readonly (readonly [Direction, typeof ArrowLeft])[] = [["left", ArrowLeft], ["right", ArrowRight], ["up", ArrowUp], ["down", ArrowDown]];
/** With less than this left of it, a widget is easier to choose below its row. */
const ENOUGH_COLUMNS = 6;
/** "…" and a space, before the first widget that was cut off. */
const MORE_COLUMNS = 3;

export const nameOf = (item: WidgetItem): string => getWidget(item.type)?.getDisplayName() ?? item.type;

export type Direction = "left" | "right" | "up" | "down";
/** Where one step takes a widget, or undefined at the edge. */
export function step(settings: Settings, id: string, direction: Direction): Place | undefined {
  const at = find(settings, id);
  if (!at) return undefined;
  const size = (row: number): number => widgetsOf(settings.lines[row] ?? []).length;
  if (direction === "left") return at.index > 0 ? { row: at.row, index: at.index - 1 } : undefined;
  if (direction === "right") return at.index < size(at.row) - 1 ? { row: at.row, index: at.index + 2 } : undefined;
  const row = at.row + (direction === "up" ? -1 : 1);
  return row >= 0 && row < ROWS ? { row, index: Math.min(at.index, size(row)) } : undefined;
}

/** Moves a widget, and tells where it is now. */
export function moveWidget(id: string, { row, index }: Place, say: (text: string) => void): void {
  changeFooter((now) => {
    const next = move(now, id, row, index);
    // Another tab may have removed it while it was dragged.
    const at = find(next, id);
    if (!at) return now;
    say(`${nameOf(at.item)}: row ${at.row + 1}, place ${at.index + 1} of ${widgetsOf(next.lines[at.row]!).length}`);
    return next;
  });
}

interface Drawing { readonly parts: readonly Part[]; readonly shown: readonly Part[]; readonly cut: number }
interface Seen { readonly item: WidgetItem; readonly left: number; readonly width: number }
interface Hidden { readonly item: WidgetItem; readonly parts: readonly Part[] }

/** The rows as Codex draws them, which widget is where in them, and which are cut off. */
function useDrawings(settings: Settings, context: RenderContext, columns: number | undefined) {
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
    const isSeen = items.map((_, i) => spots[i] !== undefined && (spots[i].to <= cut || spots[i].from < cut - ENOUGH_COLUMNS));
    return {
      drawing: { parts, shown, cut },
      seen: items.flatMap((item, i) => (isSeen[i] ? [{ item, left: spots[i]!.from, width: Math.min(spots[i]!.to, cut) - spots[i]!.from }] : [])),
      hidden: items.flatMap((item, i) => (isSeen[i] ? [] : [{ item, parts: fit(alone[i]!, width - MORE_COLUMNS) }])),
    };
  });
}

/** The footer itself. A widget is chosen by a click, and dragged, or moved as in the editor: Enter, arrows, Enter. */
export function RowsEditor({ settings, context, selected, onSelect, onRemove, focusNext, lifting, say, board }: {
  settings: Settings; context: RenderContext; selected: string | undefined; onSelect(id: string | undefined): void; onRemove(id: string): void;
  focusNext: RefObject<boolean>; lifting: Lifting; say(text: string): void; board: RefObject<HTMLDivElement | null>;
}): ReactNode {
  const line = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLSpanElement>(null);
  const beforeMove = useRef<ReturnType<typeof mark>>(undefined);
  const hasFocus = useRef(false);
  const [moving, setMoving] = useState(false);
  const columns = useColumns(line, ruler);
  const lanes = useDrawings(settings, context, columns);
  const rows = Array.from({ length: ROWS }, (_, row) => widgetsOf(settings.lines[row] ?? []));
  const { lift, handlers } = lifting;
  const chosen = selected !== undefined && find(settings, selected) ? selected : undefined;

  useLayoutEffect(() => {
    // A widget that goes to another row, or below it, is a new element and has lost the focus.
    if (!focusNext.current && !(hasFocus.current && document.activeElement === document.body)) return;
    focusNext.current = false;
    board.current!.querySelector<HTMLElement>('.st-piece[aria-pressed="true"]')?.focus({ preventScroll: true });
  });
  useEffect(() => {
    // Another tab, or Undo, has changed what is being dragged.
    lifting.letGo();
  }, [settings]);

  function select(id: string | undefined): void {
    focusNext.current = true;
    onSelect(id);
  }
  function moveTo(id: string, to: Place | undefined): void {
    if (!to) return;
    moveWidget(id, to, say);
    select(id);
  }

  function onKeyDown(event: KeyboardEvent, id: string): void {
    const at = find(settings, id)!;
    const arrow = ARROWS[event.key];
    if (id !== selected) onSelect(id);
    if (event.key === "Enter") {
      beforeMove.current = mark();
      setMoving(!moving);
    } else if (event.key === "Escape" && moving) {
      goBackTo(beforeMove.current!);
      setMoving(false);
      select(id);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      setMoving(false);
      onRemove(id);
    } else if (arrow && moving) moveTo(id, step(settings, id, event.key.slice("Arrow".length).toLowerCase() as Direction));
    else if (arrow?.[1]) {
      const all = rows.flat();
      const next = all[all.findIndex((item) => item.id === id) + arrow[1]];
      if (next) select(next.id);
    } else if (arrow) {
      // Up and down change the row, as they do while a widget is moved.
      const next = (arrow[0] < 0 ? rows.slice(0, at.row).reverse() : rows.slice(at.row + 1)).find((row) => row.length > 0);
      if (next) select(next[Math.min(at.index, next.length - 1)]!.id);
    } else if (moving && (event.key === "Home" || event.key === "End")) {
      moveTo(id, { row: at.row, index: event.key === "Home" ? 0 : rows[at.row]!.length });
    } else if (event.key === "Home" || event.key === "End") {
      const next = rows[at.row]!.at(event.key === "Home" ? 0 : -1)!;
      if (next.id !== id) select(next.id);
    } else return;
    event.preventDefault();
  }

  function piece(item: WidgetItem, style?: { left: string; width: string }, children?: ReactNode): ReactNode {
    const on = item.id === selected;
    const look = <FooterRows settings={{ ...settings, lines: [[item]] }} context={context} whole />;
    return (
      <button key={item.id} type="button" className={`st-piece${on && moving ? " moving" : ""}${lift?.key === item.id ? " lifted" : ""}`} style={style}
        data-index={rows[find(settings, item.id)!.row]!.indexOf(item)} aria-pressed={on} aria-label={nameOf(item)} title={nameOf(item)} tabIndex={on || (selected === undefined && item === rows.flat()[0]) ? 0 : -1}
        onClick={(event) => { if (lifting.endsDrag(event)) return; setMoving(false); select(item.id); }} onKeyDown={(event) => onKeyDown(event, item.id)}
        {...handlers(item.id, look, (to) => moveTo(item.id, to))}>{children}</button>
    );
  }

  // With the Terminal Width widget cxstatusline cuts the row itself, so only the widgets left below it tell.
  const isCut = lanes.some(({ drawing, hidden }) => drawing && (drawing.cut < Infinity || hidden.some(({ parts }) => parts.length > 0)));
  return (
    <>
      <div className="st-rows" ref={board} onFocus={() => { hasFocus.current = true; }} onBlur={() => {
        hasFocus.current = false;
        // A moment later, because a widget that goes to another row loses the focus and gets it again.
        if (moving) setTimeout(() => { if (!board.current?.contains(document.activeElement)) setMoving(false); });
      }}>
        {lanes.map(({ drawing, seen, hidden }, row) => (
          <div className="st-lane" key={row}>
            <b><span>Row </span>{row + 1}</b>
            <div className="st-in" role="group" aria-label={`Row ${row + 1}`}>
              <div className="st-line" ref={row === 0 ? line : undefined}>
                {row === 0 && <span className="fr-ruler" ref={ruler} />}
                {drawing && <span className="fr-row" aria-hidden>{drawing.shown.map((part, i) => <PartOfRow key={i} part={part} />)}</span>}
                {rows[row]!.length === 0 && <span className="fr-note">Empty. Codex does not show it.</span>}
                {seen.map(({ item, left, width }) => piece(item, { left: `${left}ch`, width: `${width}ch` }))}
              </div>
              {hidden.length > 0 && (
                <div className="st-rest">
                  {hidden.map(({ item, parts }, i) => {
                    const text = piece(item, undefined, parts.length > 0 ? <span className="fr-row">{parts.map((part, j) => <PartOfRow key={j} part={part} />)}</span> : <span className="fr-note">{nameOf(item)}: nothing to show yet</span>);
                    return i === 0 ? <span className="st-first" key={item.id}><span className="st-more" aria-hidden>…</span>{text}</span> : text;
                  })}
                </div>
              )}
              {lift?.to?.row === row && <i className="st-mark" style={lift.to.mark} />}
            </div>
          </div>
        ))}
      </div>
      {chosen && (
        <div className="st-move with-finger" role="group" aria-label="Move">
          <span>Move</span>
          {MOVES.map(([direction, Icon]) => {
            const to = step(settings, chosen, direction);
            return <button key={direction} type="button" aria-label={`Move ${direction}`} aria-disabled={!to || undefined} onClick={() => { if (!to) return; onSelect(chosen); moveWidget(chosen, to, say); }}><Icon size={18} aria-hidden /></button>;
          })}
        </div>
      )}
      {isCut && columns !== undefined && <p className="st-about">… stands for what a terminal of {columns + MARGIN} columns cuts off.<span className="with-keyboard"> You can still change it here.</span></p>}
      <p className="st-how">
        {rows.flat().length === 0 ? "Your footer is empty. Add a widget below." : moving ? "Arrow keys move it, also to another row. Enter to finish, Escape to put it back." : <><span className="with-keyboard">Click a widget to change it. Drag it to move it, or press Enter and use the arrow keys. Delete removes it.</span><span className="with-finger">Tap a widget to change it. Hold and drag it to move it.</span></>}
      </p>
    </>
  );
}
