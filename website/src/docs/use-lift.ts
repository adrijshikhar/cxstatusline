/** Lifting a widget with the mouse or a finger, and where it would come down among the rows. */
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { playKey } from "./sound";

/** Less than this is a click with an unsteady hand. */
const DRAG_STARTS_AFTER_PX = 5;
/** A finger that moves earlier than this wants to scroll the page. */
const HOLD_TO_LIFT_MS = 250;
/** A hand may be this far off. Further away, letting go leaves everything as it was. */
const REACH_PX = 32;

export interface Place { readonly row: number; readonly index: number }
interface Target extends Place { readonly mark: { left: number; top: number; height: number } }
export interface Lift { readonly key: string; readonly look: ReactNode; readonly x: number; readonly y: number; readonly touch: boolean; readonly to: Target | null }
interface Grab { readonly key: string; readonly look: ReactNode; drop(to: Place): void; readonly pointer: number; readonly touch: boolean; readonly x: number; readonly y: number; readonly ready: boolean }

/** The row under the pointer, before the first piece whose middle is to the right of it. */
function targetAt(board: HTMLElement, x: number, y: number): Target | null {
  const edge = board.getBoundingClientRect();
  if (x < edge.left - REACH_PX || x > edge.right + REACH_PX || y < edge.top - REACH_PX || y > edge.bottom + REACH_PX) return null;
  const lanes = [...board.querySelectorAll(".st-in")];
  const below = lanes.findIndex((lane) => y < lane.getBoundingClientRect().bottom);
  const row = below < 0 ? lanes.length - 1 : below;
  const lane = lanes[row]!.getBoundingClientRect();
  const pieces = [...lanes[row]!.querySelectorAll<HTMLElement>(".st-piece")];
  const boxes = pieces.map((piece) => piece.getBoundingClientRect());
  const found = boxes.findIndex((box) => y < box.top || (y <= box.bottom && x < box.left + box.width / 2));
  // What does not fit stands below, so the order on the screen is not the order in the row.
  const index = found < 0 ? boxes.length : Number(pieces[found]!.dataset.index);
  const next = boxes[found];
  const last = boxes.at(-1);
  const beside = next ?? last ?? lane;
  const left = next ? next.left - 7 : last ? last.right + 5 : lane.left;
  return { row, index, mark: { left: left - lane.left, top: beside.top - lane.top, height: Math.min(beside.height, 44) } };
}

/** `surface` holds everything that can be lifted, `board` the rows where it can come down. */
export function useLift(surface: RefObject<HTMLElement | null>, board: RefObject<HTMLElement | null>) {
  const grab = useRef<Grab | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Whether the last press became a drag, because a click follows it. */
  const dragged = useRef(false);
  const [lift, setLift] = useState<Lift | null>(null);

  function letGo(): void {
    clearTimeout(hold.current);
    grab.current = null;
    setLift(null);
  }
  useEffect(() => {
    // The page scrolls under a finger until a widget is lifted. React's own listener could not hold it back.
    const element = surface.current!;
    const keepStill = (event: TouchEvent): void => { if (grab.current?.ready) event.preventDefault(); };
    element.addEventListener("touchmove", keepStill, { passive: false });
    return () => {
      element.removeEventListener("touchmove", keepStill);
      clearTimeout(hold.current);
    };
  }, []);
  useEffect(() => {
    if (!lift) return;
    const cancel = (event: globalThis.KeyboardEvent): void => { if (event.key === "Escape") letGo(); };
    addEventListener("keydown", cancel);
    return () => removeEventListener("keydown", cancel);
  }, [lift !== null]);

  const handlers = (key: string, look: ReactNode, drop: (to: Place) => void) => ({
    onPointerDown(event: PointerEvent<HTMLElement>): void {
      // One finger at a time.
      if (event.button !== 0 || grab.current) return;
      dragged.current = false;
      const touch = event.pointerType === "touch";
      const now: Grab = { key, look, drop, pointer: event.pointerId, touch, x: event.clientX, y: event.clientY, ready: !touch };
      grab.current = now;
      if (!touch) return event.currentTarget.setPointerCapture(event.pointerId);
      hold.current = setTimeout(() => {
        grab.current = { ...now, ready: true };
        setLift({ key, look, x: now.x, y: now.y, touch, to: null });
        void playKey("press", " ");
      }, HOLD_TO_LIFT_MS);
    },
    onPointerMove({ clientX: x, clientY: y, pointerId }: PointerEvent): void {
      const now = grab.current;
      if (now?.pointer !== pointerId) return;
      const far = Math.hypot(x - now.x, y - now.y) >= DRAG_STARTS_AFTER_PX;
      if (!now.ready) return far ? letGo() : undefined;
      if (!far && !dragged.current) return;
      dragged.current = true;
      setLift({ key: now.key, look: now.look, x, y, touch: now.touch, to: targetAt(board.current!, x, y) });
    },
    onPointerUp({ clientX, clientY, pointerId }: PointerEvent): void {
      const now = grab.current;
      if (now?.pointer !== pointerId) return;
      // Measured again, because the page may have scrolled under a hand that is still.
      const to = dragged.current ? targetAt(board.current!, clientX, clientY) : null;
      letGo();
      if (!to) return;
      void playKey("press", " ");
      now.drop(to);
    },
    onPointerCancel({ pointerId }: PointerEvent): void { if (grab.current?.pointer === pointerId) letGo(); },
    // A held finger lifts the widget, and opens no menu.
    onContextMenu(event: MouseEvent): void { if (grab.current?.touch) event.preventDefault(); },
  });
  /** The click that follows a drag. One from the keyboard has no count. */
  const endsDrag = ({ detail }: MouseEvent): boolean => detail > 0 && dragged.current;
  return { lift, letGo, handlers, endsDrag };
}
export type Lifting = ReturnType<typeof useLift>;
