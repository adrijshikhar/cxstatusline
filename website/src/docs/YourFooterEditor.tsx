import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Trash2, Undo2 } from "lucide-react";
import type { WidgetType } from "../../../src/types/Widget";
import { getPowerlineThemes } from "../../../src/utils/colors";
import { Button } from "./Button";
import { KeyRow } from "./KeyRow";
import { LAYOUTS, nameOfLayout, startFrom } from "./layouts";
import { describe } from "./pages";
import { HEADER_PX, PickOne } from "./Picker";
import { nameOf, RowsEditor } from "./RowsEditor";
import { sample } from "./sample";
import { commandOf, Copied, copy, CopyCommand, TakeToCodex, useSaid } from "./TakeToCodex";
import { themeName } from "./theme-name";
import { useLift, type Place } from "./use-lift";
import { changeFooter, undo, useCanUndo, useYourFooter } from "./use-your-footer";
import { WidgetAdder } from "./WidgetAdder";
import { find, fresh, move, place, remove, replace, widgetsOf, withTheme } from "./your-footer";

/** Nothing in particular has the focus, as after a click beside the editor, and the rows can be seen. */
function isOnPage(event: Event, board: HTMLElement): boolean {
  const { top, bottom } = board.getBoundingClientRect();
  return (event.target as Element).matches("body, main") && bottom > HEADER_PX && top < innerHeight;
}

/** The one place that shows the final footer, arranges it, and gives it away. */
export function YourFooterEditor({ children }: { children?: ReactNode }): ReactNode {
  const settings = useYourFooter();
  const canUndo = useCanUndo();
  const all = settings.lines.flatMap(widgetsOf);
  const [movingId, setMovingId] = useState<string>();
  const [chosen, setChosen] = useState<string>();
  const selected = chosen !== undefined && find(settings, chosen) ? chosen : all[0]?.id;
  const at = selected !== undefined ? find(settings, selected) : undefined;
  const theme = settings.powerline.enabled ? settings.powerline.theme || "custom" : "";
  const themes = getPowerlineThemes().filter((name) => name !== "custom" || theme === "custom");
  const layout = nameOfLayout(settings);

  const surface = useRef<HTMLDivElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const focusRow = useRef(false);
  const lifting = useLift(surface, board);
  const { lift } = lifting;
  const [said, say] = useState("");
  const [copied, sayCopied] = useSaid<"command">();
  /** The command that was last copied, or tried to. */
  const [taken, setTaken] = useState<{ command: string; ok: boolean }>();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "z" || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
      const target = event.target as Element;
      // In a field it takes back what was typed there.
      if (target.closest("input") || !(isOnPage(event, board.current!) || surface.current!.contains(target))) return;
      event.preventDefault();
      takeBack(true);
    };
    addEventListener("keydown", onKeyDown);
    return () => removeEventListener("keydown", onKeyDown);
  }, []);

  /** What comes back is chosen. With `focus`, the keyboard goes there too, unless it is busy with something else. */
  function takeBack(focus: boolean): void {
    const active = document.activeElement!;
    const step = undo();
    if (!step) return;
    setMovingId(undefined);
    say("Undone");
    if (step.widget === undefined) return;
    setChosen(step.widget);
    if (focus && active.matches("body, main, .st-piece")) focusRow.current = true;
  }
  /** The next widget gets the focus, or the way to a new one. */
  function take(id: string): void {
    const next = all[all.findIndex((item) => item.id === id) + 1] ?? all.at(-2);
    say(`${nameOf(find(settings, id)!.item)} removed, ${all.length - 1} left`);
    changeFooter((now) => remove(now, id));
    setChosen(next?.id);
    if (next) focusRow.current = true;
    else search.current!.focus();
  }
  /** After the chosen widget, or where it was let go. Returns the row. */
  function add(type: WidgetType, to: Place = at ? { row: at.row, index: at.index + 1 } : { row: 0, index: 0 }): number {
    changeFooter((now) => {
      const item = fresh(now, type);
      const next = move(place(now, item, to.row), item.id, to.row, to.index);
      setChosen(item.id);
      say(`${nameOf(item)} added: row ${to.row + 1}, place ${find(next, item.id)!.index + 1} of ${widgetsOf(next.lines[to.row]!).length}`);
      return next;
    });
    return to.row;
  }
  function copyCommand(): void {
    const command = commandOf(settings);
    void copy(command).then((ok) => {
      sayCopied("command", ok ? "Copied" : "Not copied");
      setTaken({ command, ok });
    });
  }

  return (
    <>
      <div className="ex yf st not-content" ref={surface} data-pagefind-ignore>
        <div className="st-top">
          <span className="st-label" id="st-from">Start from</span>
          <ToggleGroup className="seg" aria-labelledby="st-from" value={layout ? [layout] : []} onValueChange={([next]) => {
            if (next === undefined) return;
            changeFooter((now) => startFrom(next, now));
            setChosen(undefined);
            say(`Layout: ${next}`);
          }}>
            {LAYOUTS.map((name) => <Toggle key={name} value={name}>{name}</Toggle>)}
          </ToggleGroup>
          <div className="yf-back">
            <PickOne label="Theme" value={theme} choices={[{ value: "", label: "None" }, ...themes.map((name) => ({ value: name, label: themeName(name) }))]} onChoose={(name) => changeFooter((now) => withTheme(now, name))} />
            <Button look="quiet" icon={Undo2} idle={!canUndo} title="Ctrl+Z or ⌘Z" onClick={() => takeBack(false)}>Undo</Button>
            <CopyCommand settings={settings} said={copied.command} onCopy={copyCommand} look="main" />
          </div>
          {taken && taken.command === commandOf(settings) && <Copied ok={taken.ok} />}
        </div>
        <RowsEditor movingId={movingId} setMovingId={setMovingId} settings={settings} context={sample()} selected={selected} onSelect={setChosen} onRemove={take} focusNext={focusRow} lifting={lifting} say={say} board={board} />
        <p className="sr-only" aria-live="polite">{copied.command ?? said}</p>
        {at && (
          <KeyRow key={at.item.id} item={at.item} onChange={(next) => changeFooter((now) => replace(now, next))}
            elsewhere={(event) => isOnPage(event, board.current!) || Boolean((event.target as Element).closest(".st-piece"))}
            below={<p className="st-is">{describe(at.item.type)}</p>}>
            <Button look="quiet" icon={Trash2} aria-label={`Remove ${nameOf(at.item)}`} onClick={() => take(at.item.id)}>Remove</Button>
          </KeyRow>
        )}
        <WidgetAdder settings={settings} lifting={lifting} onAdd={add} search={search} />
        {lift && <span className="st-ghost" aria-hidden style={{ left: lift.x - 20, top: lift.y + (lift.touch ? -52 : 14) }}>{lift.look}</span>}
      </div>
      {children}
      <TakeToCodex settings={settings} said={copied.command} onCopy={copyCommand} onCopySettings={() => setTaken(undefined)} />
    </>
  );
}
