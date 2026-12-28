import { Checkbox } from "@base-ui/react/checkbox";
import { Toolbar } from "@base-ui/react/toolbar";
import { Check, RotateCcw } from "lucide-react";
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
function FieldInput({ name, field, focus, onChange, onClear, onClose }: { name: string; field: Field; focus: boolean; onChange(value: string): void; onClear(): void; onClose(keep: boolean): void }): ReactNode {
  const hint = useId();
  const input = useId();
  const box = useRef<HTMLDivElement & HTMLFieldSetElement>(null);
  useEffect(() => {
    // The bar at the bottom would cover a field that opens behind it.
    box.current!.scrollIntoView({ block: "nearest" });
    if (focus) box.current!.querySelector<HTMLElement>('[role="checkbox"]')?.focus();
  }, []);
  const close = (event: KeyboardEvent): void => {
    event.stopPropagation();
    // Enter on a button presses that button.
    if (event.key !== "Escape" && (event.key !== "Enter" || event.target instanceof HTMLButtonElement)) return;
    // The key that opened the field gets the focus, and must not get this Enter as well.
    event.preventDefault();
    onClose(event.key === "Enter");
  };
  if (field.kind === "checks") {
    const on = field.value.split(",").filter(Boolean);
    return (
      <fieldset className="kr-field" ref={box} aria-label={name} onKeyDown={close}>
        {field.options!.map(({ value, label }) => (
          <label key={value}>
            <Checkbox.Root className="kr-check" checked={on.includes(value)} onCheckedChange={() => onChange((on.includes(value) ? on.filter((other) => other !== value) : [...on, value]).join(","))}>
              <Checkbox.Indicator><Check size={13} strokeWidth={3} aria-hidden /></Checkbox.Indicator>
            </Checkbox.Root>
            {`${name} ${label.replace("a git repo", "a Git repository")}`}
          </label>
        ))}
      </fieldset>
    );
  }
  if (field.kind === "select") {
    return (
      <div className="kr-field" ref={box} onKeyDown={(event) => event.stopPropagation()}>
        <span>{name}</span>
        <PickFrom label={name} value={field.value} groups={[{ label: "", items: field.options! }]} defaultOpen onChoose={onChange} />
      </div>
    );
  }
  return (
    <div className="kr-field" ref={box} onKeyDown={close}>
      <label htmlFor={input}>{name}</label>
      <input id={input} autoFocus={focus} type="text" inputMode={field.kind === "number" ? "numeric" : undefined} value={field.value} aria-describedby={hint} onChange={(event) => onChange(field.kind === "number" ? event.target.value.replace(/\D/g, "") : event.target.value)} />
      {field.clear && <Button look="quiet" icon={RotateCcw} disabled={field.usual} onClick={onClear}>Reset</Button>}
      {field.hint && <small id={hint}>{field.hint}</small>}
    </div>
  );
}

/** The editor's row for one widget: its name, its keys, and the field a key opens. */
export function KeyRow({ item, onChange, children }: { item: WidgetItem; onChange(item: WidgetItem): void; children?: ReactNode }): ReactNode {
  const root = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const before = useRef(item);
  const { down, push, release } = useKeyDown();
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
  function onKeyDown(event: KeyboardEvent): void {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = keys.find((candidate) => candidate.key === event.key);
    if (!key) return;
    event.preventDefault();
    if (!event.repeat) use(key);
  }

  return (
    <div className="kr" ref={root} tabIndex={-1} role="group" aria-label={`Keys of ${widget.getDisplayName()}`} onKeyDown={onKeyDown} onKeyUp={release}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) release(); }}
      onClick={(event) => { if (!(event.target as Element).closest("button, input, select, label")) root.current?.focus(); }}>
      <div className="kr-name">
        <span>{`▶  ${displayText}${modifiers ? ` ${modifiers}` : ""}`}</span>
        <small className="with-keyboard"><span className="kr-idle">Press a key, or click one</span><span className="kr-live">Keys are live</span></small><small className="with-finger">Tap a key</small>
        {children}
      </div>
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
        <FieldInput key={`${asked.action}${i}`} name={field.name ?? asked.name} field={field} focus={i === 0} onChange={(value) => onChange(field.set(value))} onClear={() => onChange(field.clear!())}
          onClose={(keep) => {
            if (!keep) onChange(restore(item, asked.action, before.current));
            setAsking(null);
            root.current!.querySelector<HTMLElement>(`[data-key="${CSS.escape(asked.key)}"]`)!.focus();
          }} />
      ))}
    </div>
  );
}
