import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import type { Settings } from "../../../src/types/Settings";
import type { WidgetItem } from "../../../src/types/Widget";
import { getWidget } from "../../../src/utils/widgets";
import { playKey } from "./sound";
import { changeFooter, goBackTo, mark } from "./use-your-footer";
import { find, move, ROWS, widgetsOf } from "./your-footer";

/** Less than this is a click with an unsteady hand. */
const DRAG_STARTS_AFTER_PX = 5;
/** A finger that moves earlier than this wants to scroll the page. */
const HOLD_TO_LIFT_MS = 250;
const ARROWS: Record<string, readonly [row: number, column: number]> = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };

interface Place { row: number; index: number }
interface Drag { id: string; moved: boolean; at: string; lifted: boolean; pointer: number; from: { x: number; y: number }; by: { x: number; y: number }; box: DOMRect; to: Place | null }

export const nameOf = (item: WidgetItem): string => getWidget(item.type)?.getDisplayName() ?? item.type;

const placeOf = (settings: Settings, id: string): string => {
  const at = find(settings, id);
  return at ? `${at.row}.${at.index}` : "";
};

/** A hand may be this far off. Further away, letting go leaves everything as it was. */
const REACH_PX = 32;

/** The row under the pointer, before the first piece whose middle is to the right of it. */
function placeAt(board: HTMLElement, x: number, y: number): Place | null {
  const edge = board.getBoundingClientRect();
  if (x < edge.left - REACH_PX || x > edge.right + REACH_PX || y < edge.top - REACH_PX || y > edge.bottom + REACH_PX) return null;
  const lanes = [...board.querySelectorAll(".re-lane")];
  const below = lanes.findIndex((lane) => y < lane.getBoundingClientRect().bottom);
  const row = below < 0 ? lanes.length - 1 : below;
  const pieces = [...lanes[row]!.querySelectorAll(".re-piece")];
  const index = pieces.findIndex((piece) => {
    const box = piece.getBoundingClientRect();
    return y < box.top || (y <= box.bottom && x < box.left + box.width / 2);
  });
  return { row, index: index < 0 ? pieces.length : index };
}

/** The widgets of every row. They are dragged, or moved as in the editor: Enter, arrows, Enter. */
export function RowsEditor({ settings, selected, onSelect, onRemove, focusNext }: { settings: Settings; selected: string | undefined; onSelect(id: string | undefined): void; onRemove(id: string): void; focusNext: RefObject<boolean> }): ReactNode {
  const board = useRef<HTMLDivElement>(null);
  const beforeMove = useRef<ReturnType<typeof mark>>(undefined);
  const lifted = useRef(false);
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [moving, setMoving] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [said, setSaid] = useState("");
  const rows = Array.from({ length: ROWS }, (_, row) => widgetsOf(settings.lines[row] ?? []));

  useEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    board.current!.querySelector<HTMLElement>('.re-piece[aria-pressed="true"]')?.focus();
  });
  useEffect(() => {
    if (!drag) return;
    const cancel = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") letGo(); };
    addEventListener("keydown", cancel);
    return () => removeEventListener("keydown", cancel);
  }, [drag !== null]);

  useEffect(() => {
    // The page scrolls under a finger until a widget is lifted. React's own listener could not hold it back.
    const element = board.current!;
    const keepStill = (event: TouchEvent): void => { if (lifted.current) event.preventDefault(); };
    element.addEventListener("touchmove", keepStill, { passive: false });
    return () => {
      element.removeEventListener("touchmove", keepStill);
      clearTimeout(hold.current);
    };
  }, []);

  const gone = drag !== null && placeOf(settings, drag.id) !== drag.at;
  useEffect(() => {
    // Another tab removed the widget or moved it away, so no pointer will report its end here.
    if (gone) letGo();
  }, [gone]);

  function select(id: string | undefined): void {
    focusNext.current = true;
    onSelect(id);
  }
  function moveTo(id: string, { row, index }: Place): void {
    changeFooter((now) => {
      const next = move(now, id, row, index);
      // Another tab may have removed it while it was dragged.
      const at = find(next, id);
      if (!at) return now;
      setSaid(`${nameOf(at.item)}: row ${at.row + 1}, place ${at.index + 1} of ${widgetsOf(next.lines[at.row]!).length}`);
      return next;
    });
    select(id);
  }

  function onPointerDown(event: PointerEvent<HTMLButtonElement>, id: string): void {
    // One finger at a time.
    if (event.button !== 0 || drag) return;
    const touch = event.pointerType === "touch";
    if (!touch) event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ id, moved: false, at: placeOf(settings, id), lifted: !touch, pointer: event.pointerId, from: { x: event.clientX, y: event.clientY }, by: { x: 0, y: 0 }, box: event.currentTarget.getBoundingClientRect(), to: null });
    if (touch) hold.current = setTimeout(() => {
      lifted.current = true;
      setDrag((now) => now && { ...now, lifted: true });
      void playKey("press", " ");
    }, HOLD_TO_LIFT_MS);
  }
  function onPointerMove({ clientX, clientY, pointerId }: PointerEvent): void {
    if (drag?.pointer !== pointerId) return;
    const by = { x: clientX - drag.from.x, y: clientY - drag.from.y };
    if (!drag.lifted) {
      if (Math.hypot(by.x, by.y) >= DRAG_STARTS_AFTER_PX) letGo();
      return;
    }
    if (!drag.moved && Math.hypot(by.x, by.y) < DRAG_STARTS_AFTER_PX) return;
    setDrag({ ...drag, moved: true, by, to: placeAt(board.current!, clientX, clientY) });
  }
  function onPointerUp({ pointerId }: PointerEvent): void {
    if (drag?.pointer !== pointerId) return;
    if (drag.to) {
      moveTo(drag.id, drag.to);
      void playKey("press", " ");
    }
    letGo();
  }
  function letGo(): void {
    clearTimeout(hold.current);
    lifted.current = false;
    setDrag(null);
  }

  function onKeyDown(event: KeyboardEvent, id: string): void {
    const at = find(settings, id)!;
    const arrow = ARROWS[event.key];
    if (event.key === "Enter") {
      beforeMove.current = mark();
      setMoving(!moving);
    } else if (event.key === "Escape" && moving) {
      goBackTo(beforeMove.current!);
      setMoving(false);
      select(id);
    }
    else if (event.key === "Delete" || event.key === "Backspace") {
      setMoving(false);
      onRemove(id);
    } else if (arrow && moving) {
      const row = Math.min(ROWS - 1, Math.max(0, at.row + arrow[0]));
      if (row !== at.row) moveTo(id, { row, index: Math.min(at.index, rows[row]!.length) });
      else if (arrow[1] < 0 && at.index > 0) moveTo(id, { row, index: at.index - 1 });
      else if (arrow[1] > 0 && at.index < rows[row]!.length - 1) moveTo(id, { row, index: at.index + 2 });
    } else if (arrow?.[1]) {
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

  const dragged = drag && (drag.moved || (drag.lifted && lifted.current)) && find(settings, drag.id)?.item;
  return (
    <div className="re" ref={board} onBlur={() => {
      // A moment later, because a widget that goes to another row loses the focus and gets it again.
      if (moving) setTimeout(() => { if (!board.current?.contains(document.activeElement)) setMoving(false); });
    }}>
      {rows.map((items, row) => (
        <div className="re-lane" key={row}>
          <span className="re-row">Row {row + 1}</span>
          <div className="re-pieces" role="group" aria-label={`Row ${row + 1}`}>
            {items.map((item, index) => {
              const on = item.id === selected;
              return [
                drag?.to?.row === row && drag.to.index === index && <i key="mark" className="re-mark" />,
                <button key={item.id} type="button" className={`re-piece${on && moving ? " moving" : ""}${dragged && drag.id === item.id ? " lifted" : ""}`} aria-pressed={on} tabIndex={on || (selected === undefined && row === 0 && index === 0) ? 0 : -1}
                  onClick={() => { setMoving(false); select(item.id); }} onKeyDown={(event) => onKeyDown(event, item.id)}
                  onPointerDown={(event) => onPointerDown(event, item.id)} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={(event) => { if (drag?.pointer === event.pointerId) letGo(); }}>
                  {on && moving ? "◆ " : ""}{nameOf(item)}
                </button>,
              ];
            })}
            {drag?.to?.row === row && drag.to.index >= items.length && <i className="re-mark" />}
            {items.length === 0 && drag?.to?.row !== row && <span className="fr-note">Empty</span>}
          </div>
        </div>
      ))}
      <p className="re-how">
        {rows.every((row) => row.length === 0) ? "Codex does not show empty rows." : moving ? "Arrow keys move it, also to another row. Enter to finish, Escape to put it back." : <><span className="with-keyboard">Drag a widget to move it, or press Enter and use the arrow keys, as in the editor. Delete removes it.</span><span className="with-finger">Hold a widget, then drag it, also to another row.</span></>}
      </p>
      <p className="sr-only" aria-live="polite">{said}</p>
      {dragged && <span className="re-piece ghost" aria-hidden style={{ left: drag.box.left, top: drag.box.top, width: drag.box.width, translate: `${drag.by.x}px ${drag.by.y}px` }}>{nameOf(dragged)}</span>}
    </div>
  );
}
