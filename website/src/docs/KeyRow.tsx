import { Toolbar } from "@base-ui/react/toolbar";
import { RotateCcw } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { WidgetItem } from "../../../src/types/Widget";
import { getNumberFormatModifierText } from "../../../src/utils/number-format";
import { getWidget } from "../../../src/utils/widgets";
import { getHideModifierText } from "../../../src/widgets/shared/hideable";
import { getLabelModifierText } from "../../../src/widgets/shared/raw-or-labeled";
import { Button } from "./Button";
import { PickFrom } from "./Picker";
import { playKey } from "./sound";
import { fieldsFor, keysOf, press, restore, type Field, type Key } from "./widget-keys";

/** A key that was only clicked still has to be seen going down. */
const SHORTEST_PRESS_MS = 120;

/** The key that is down. It comes up when it is let go. */
function useKeyDown(): { down: string | null; push(key: string): void; release(): void } {
  const [down, setDown] = useState<string | null>(null);
  // Also outside the state: a click lets go before the next drawing.
  const held = useRef<string | null>(null);
  const since = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    down,
    push(key) {
      clearTimeout(timer.current);
      since.current = performance.now();
      held.current = key;
      setDown(key);
      void playKey("press", key);
    },
    release() {
      const key = held.current;
      if (key === null) return;
      held.current = null;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        setDown(null);
        void playKey("release", key);
      }, Math.max(0, SHORTEST_PRESS_MS - (performance.now() - since.current)));
    },
  };
}

/** Escape gives up what was typed since the field was opened. */
function FieldInput({ name, field, focus, onChange, onRefuse, onClear, onClose }: { name: string; field: Field; focus: boolean; onChange(value: string): void; onRefuse(): void; onClear(): void; onClose(keep: boolean): void }): ReactNode {
  const hint = useId();
  const input = useId();
  const box = useRef<HTMLDivElement>(null);
  const typing = useRef<HTMLInputElement>(null);
  /** What was typed and is not allowed. The widget has its old value meanwhile. */
  const [refused, setRefused] = useState<string>();
  const problem = refused === undefined ? undefined : field.problem?.(refused);
  useEffect(() => {
    // The bar at the bottom would cover a field that opens behind it.
    box.current!.scrollIntoView({ block: "nearest" });
  }, []);
  const close = (event: KeyboardEvent): void => {
    event.stopPropagation();
    // Enter on a button presses that button.
    if (event.key !== "Escape" && (event.key !== "Enter" || event.target instanceof HTMLButtonElement)) return;
    // The key that opened the field gets the focus, and must not get this Enter as well.
    event.preventDefault();
    if (event.key === "Escape" || !problem) onClose(event.key === "Enter");
  };
  function type(value: string): void {
    const wrong = field.problem?.(value) !== undefined;
    setRefused(wrong ? value : undefined);
    if (wrong) onRefuse();
    else onChange(value);
  }
  if (field.kind === "select") {
    return (
      <div className="kr-field" ref={box} onKeyDown={(event) => event.stopPropagation()} onKeyDownCapture={(event) => {
        // With its list closed, Escape closes the field. While it is open the keyboard is in the list, outside of this box.
        const target = event.target as Element;
        if (event.key !== "Escape" || !event.currentTarget.contains(target) || target.getAttribute("aria-expanded") !== "false") return;
        event.preventDefault();
        event.stopPropagation();
        onClose(true);
      }}>
        <span>{name}</span>
        <PickFrom label={name} value={field.value} groups={[{ label: "", items: field.options! }]} defaultOpen onChoose={onChange} />
      </div>
    );
  }
  return (
    <div className="kr-field" ref={box} onKeyDown={close}>
      <label htmlFor={input}>{name}</label>
      <input id={input} ref={typing} autoFocus={focus} type="text" inputMode={field.kind === "number" ? "numeric" : undefined} value={refused ?? field.value} aria-invalid={problem !== undefined} aria-describedby={hint} onChange={(event) => type(field.kind === "number" ? event.target.value.replace(/\D/g, "") : event.target.value)} />
      {field.clear && <Button look="quiet" icon={RotateCcw} disabled={field.usual} onClick={() => {
        // The button is about to be disabled, which would drop the focus, and with it close the field.
        typing.current!.focus();
        setRefused(undefined);
        onClear();
      }}>Reset</Button>}
      <small id={hint} className={problem && "kr-problem"} aria-live="polite">{problem ?? field.hint}</small>
    </div>
  );
}

/** The editor's row for one widget: its name, its keys, and the field a key opens. */
export function KeyRow({ item, onChange, elsewhere, below, children }: { item: WidgetItem; onChange(item: WidgetItem): void; /** Keys that are pressed outside of this row, and still meant for it. */ elsewhere?: (event: Event) => boolean; below?: ReactNode; children?: ReactNode }): ReactNode {
  const root = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const before = useRef(item);
  const { down, push, release } = useKeyDown();
  const pressed = useRef(false);
  useEffect(() => {
    if (asking === null) return;
    const follow = ({ type }: Event): void => { pressed.current = type === "pointerdown"; };
    const types = ["pointerdown", "pointerup", "pointercancel"];
    for (const type of types) addEventListener(type, follow, true);
    return () => { for (const type of types) removeEventListener(type, follow, true); };
  }, [asking]);
  const widget = getWidget(item.type)!;
  const { displayText, modifierText } = widget.getEditorDisplay(item);
  const modifiers = [modifierText, getNumberFormatModifierText(item), getLabelModifierText(item), getHideModifierText(item, widget.getHideableStates?.() ?? [])].filter(Boolean).join(" ");
  const keys = keysOf(item);
  const asked = keys.find(({ action }) => action === asking);
  const fields = asked ? fieldsFor(item, asked.action) : [];

  function use({ key, action }: Key): void {
    push(key);
    if (fieldsFor(item, action).length > 0) {
      before.current = item;
      setAsking(asking === action ? null : action);
    }
    else {
      setAsking(null);
      onChange(press(item, action));
    }
  }
  function onKeyDown(event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "repeat" | "preventDefault">): void {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = keys.find((candidate) => candidate.key === event.key);
    if (!key) return;
    event.preventDefault();
    if (!event.repeat) use(key);
  }

  // The newest one, so that the listeners are added once.
  const handle = useRef({ onKeyDown, release, elsewhere });
  handle.current = { onKeyDown, release, elsewhere };
  useEffect(() => {
    if (!elsewhere) return;
    const down = (event: globalThis.KeyboardEvent): void => { if (!event.defaultPrevented && handle.current.elsewhere!(event)) handle.current.onKeyDown(event); };
    const up = (): void => handle.current.release();
    addEventListener("keydown", down);
    addEventListener("keyup", up);
    return () => {
      removeEventListener("keydown", down);
      removeEventListener("keyup", up);
    };
  }, [elsewhere !== undefined]);

  return (
    <div className="kr" ref={root} tabIndex={-1} role="group" aria-label={`Keys of ${widget.getDisplayName()}`} onKeyDown={onKeyDown} onKeyUp={release}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        release();
        // Going on to something else closes a field. A list opens outside of this box, and closes itself.
        if (fields.every(({ kind }) => kind === "select")) return;
        const close = (): void => void setTimeout(() => { if (!root.current?.contains(document.activeElement)) setAsking(null); });
        // What is being pressed must not move away before it is let go.
        if (pressed.current) addEventListener("pointerup", close, { once: true });
        else close();
      }}
      onClick={(event) => { if (!(event.target as Element).closest("button, input, select, label")) root.current?.focus(); }}>
      <div className="kr-name" data-pagefind-ignore>
        <span aria-live="polite">{`▶  ${displayText}${modifiers ? ` ${modifiers}` : ""}`}</span>
        <small className="with-keyboard"><span className="kr-idle">{elsewhere ? "Press a key, or click one" : "Click one, then type"}</span><span className="kr-live">Keys are live</span></small><small className="with-finger">Tap a key</small>{fields.some(({ kind }) => kind !== "select") && <small className="kr-typing"><span className="with-keyboard">Enter keeps it, Escape puts it back</span><span className="with-finger">Return keeps it</span></small>}
        {children}
      </div>
      {below}
      {keys.length > 0 && (
        <Toolbar.Root className="kr-keys" aria-label={`Keys of ${widget.getDisplayName()}`}>
          {keys.map((key) => (
            <Toolbar.Button key={key.key} data-key={key.key} className={down === key.key ? "kr-key down" : "kr-key"} aria-pressed={fieldsFor(item, key.action).length > 0 ? undefined : key.on} aria-expanded={fieldsFor(item, key.action).length > 0 ? asking === key.action : undefined} data-on={key.on || undefined} onClick={() => { use(key); release(); }}>
              <kbd>{key.key}</kbd>{key.name}
            </Toolbar.Button>
          ))}
        </Toolbar.Root>
      )}
      {asked && fields.map((field, i) => (
        <FieldInput key={`${asked.action}${i}`} name={field.name ?? asked.name} field={field} focus={i === 0} onChange={(value) => onChange(field.set(value))} onRefuse={() => onChange(restore(item, asked.action, before.current))} onClear={() => onChange(field.clear!())}
          onClose={(keep) => {
            if (!keep) onChange(restore(item, asked.action, before.current));
            setAsking(null);
            root.current!.querySelector<HTMLElement>(`[data-key="${CSS.escape(asked.key)}"]`)!.focus();
          }} />
      ))}
    </div>
  );
}
