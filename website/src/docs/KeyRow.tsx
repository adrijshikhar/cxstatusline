import { Checkbox } from "@base-ui/react/checkbox";
import { Check } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { WidgetItem } from "../../../src/types/Widget";
import { getNumberFormatModifierText } from "../../../src/utils/number-format";
import { getWidget } from "../../../src/utils/widgets";
import { getHideModifierText } from "../../../src/widgets/shared/hideable";
import { getLabelModifierText } from "../../../src/widgets/shared/raw-or-labeled";
import { PickFrom } from "./Picker";
import { playKey } from "./sound";
import { fieldFor, keysOf, press, type Field, type Key } from "./widget-keys";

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

function FieldInput({ name, field, onChange, onClose }: { name: string; field: Field; onChange(value: string): void; onClose(): void }): ReactNode {
  const hint = useId();
  const close = (event: KeyboardEvent): void => {
    event.stopPropagation();
    if (event.key === "Enter" || event.key === "Escape") onClose();
  };
  if (field.kind === "checks") {
    const on = field.value.split(",").filter(Boolean);
    return (
      <fieldset className="kr-field" onKeyDown={close}>
        <legend>{name}</legend>
        {field.options!.map(({ value, label }, i) => (
          <label key={value}>
            <Checkbox.Root className="kr-check" autoFocus={i === 0} checked={on.includes(value)} onCheckedChange={() => onChange((on.includes(value) ? on.filter((other) => other !== value) : [...on, value]).join(","))}>
              <Checkbox.Indicator><Check size={13} strokeWidth={3} aria-hidden /></Checkbox.Indicator>
            </Checkbox.Root>
            {label}
          </label>
        ))}
      </fieldset>
    );
  }
  if (field.kind === "select") {
    return (
      <div className="kr-field" onKeyDown={(event) => event.stopPropagation()}>
        <span>{name}</span>
        <PickFrom label={name} value={field.value} groups={[{ label: "", items: field.options! }]} defaultOpen onChoose={onChange} />
      </div>
    );
  }
  return (
    <label className="kr-field" onKeyDown={close}>
      <span>{name}</span>
      <input autoFocus type="text" inputMode={field.kind === "number" ? "numeric" : undefined} value={field.value} aria-describedby={hint} onChange={(event) => onChange(field.kind === "number" ? event.target.value.replace(/\D/g, "") : event.target.value)} />
      {field.hint && <small id={hint}>{field.hint}</small>}
    </label>
  );
}

/** The editor's row for one widget: its name, its keys, and the field a key opens. */
export function KeyRow({ item, onChange, children }: { item: WidgetItem; onChange(item: WidgetItem): void; children?: ReactNode }): ReactNode {
  const root = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const { down, push, release } = useKeyDown();
  const widget = getWidget(item.type)!;
  const { displayText, modifierText } = widget.getEditorDisplay(item);
  const modifiers = [modifierText, getNumberFormatModifierText(item), getLabelModifierText(item), getHideModifierText(item, widget.getHideableStates?.() ?? [])].filter(Boolean).join(" ");
  const keys = keysOf(item);
  const asked = keys.find(({ action }) => action === asking);
  const field = asked && fieldFor(item, asked.action);

  function use({ key, action }: Key): void {
    push(key);
    if (fieldFor(item, action)) setAsking(asking === action ? null : action);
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
        <small><span className="with-keyboard">Click here and press a key, as in the editor</span><span className="with-finger">Tap a key</span></small>
      </div>
      {keys.length > 0 && (
        <div className="kr-keys">
          {keys.map((key) => (
            <button key={key.key} type="button" className={down === key.key ? "kr-key down" : "kr-key"} aria-pressed={fieldFor(item, key.action) ? undefined : key.on} aria-expanded={fieldFor(item, key.action) ? asking === key.action : undefined} data-on={key.on || undefined} onClick={() => { use(key); release(); }}>
              <kbd>{key.key}</kbd>{key.name}
            </button>
          ))}
        </div>
      )}
      {asked && field && <FieldInput key={asked.action} name={asked.name} field={field} onChange={(value) => onChange(field.set(value))} onClose={() => { setAsking(null); root.current?.focus(); }} />}
      {children}
    </div>
  );
}
