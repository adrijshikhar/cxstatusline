import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { useRef, useState, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { DEFAULT_SETTINGS, type Settings } from "../../../src/types/Settings";
import type { WidgetItem, WidgetType } from "../../../src/types/Widget";
import { renderStatusLines } from "../../../src/utils/renderer";
import { getWidget } from "../../../src/utils/widgets";
import { Button } from "./Button";
import { KeyRow } from "./KeyRow";
import { FooterNote, FooterRows } from "./Rows";
import { sample, type Situation } from "./sample";
import { changeFooter, useYourFooter } from "./use-your-footer";
import { find, fresh, place, remove, replace, ROWS } from "./your-footer";

const SITUATIONS: Record<Situation, string> = { "no-git": "outside a repository", "no-data": "before there is data" };

function situationOf(type: WidgetType): Situation | undefined {
  const widget = getWidget(type)!;
  if (widget.getCategory() === "Git") return "no-git";
  return widget.getHideableStates?.().some(({ key }) => key === "no-data") ? "no-data" : undefined;
}

const only = (item: WidgetItem): Settings => ({ ...DEFAULT_SETTINGS, lines: [[item]] });

function RowButtons({ item, row }: { item: WidgetItem; row: number | undefined }): ReactNode {
  return (
    <span className={row === undefined ? "ex-rows" : "ex-rows placed"}>
      <span aria-live="polite">{row === undefined ? "Add to your footer" : "In your footer"}</span>
      <ToggleGroup className="seg" aria-label="Row of your footer" value={row === undefined ? [] : [String(row)]}
        onValueChange={([next]) => next !== undefined && changeFooter((settings) => place(settings, row === undefined ? { ...item, id: fresh(settings, item.type).id } : item, Number(next)))}>
        {Array.from({ length: ROWS }, (_, r) => <Toggle key={r} value={String(r)}>Row {r + 1}</Toggle>)}
      </ToggleGroup>
    </span>
  );
}

/** One widget: how it looks, its keys as in the editor, and its place in the reader's footer. */
export function Example({ type }: { type: WidgetType }): ReactNode {
  const yours = useYourFooter();
  // The default layout has the Session ID under its former name, which presets use.
  const names: readonly WidgetType[] = type === "codex-session-id" ? [type, "claude-session-id"] : [type];
  const placed = yours.lines.flat().find((item) => names.includes(item.type));
  const [own, setOwn] = useState(() => fresh(DEFAULT_SETTINGS, type));
  const [missing, setMissing] = useState(false);
  const foot = useRef<HTMLDivElement>(null);
  const item = placed ?? own;
  const situation = situationOf(type);
  const context = sample(missing ? situation : undefined);
  // The renderer writes "codex" when no widget has anything to show.
  const hidden = renderStatusLines(only(item), { ...context, terminalWidth: 120 }).join("") === "codex";

  return (
    <div className="ex not-content">
      <div className="ex-top">
        {hidden ? <FooterNote>Hidden: this widget shows nothing here.</FooterNote> : <FooterRows settings={only(item)} context={context} />}
        {situation && <span data-pagefind-ignore><Button onClick={() => setMissing(!missing)}>{missing ? "Show it with data again" : `Show it ${SITUATIONS[situation]}`}</Button></span>}
      </div>
      <KeyRow key={item.id} item={item} onChange={(next) => (placed ? changeFooter((settings) => replace(settings, next)) : setOwn(next))} />
      <div className="ex-foot" ref={foot} data-pagefind-ignore>
        <RowButtons item={item} row={placed && find(yours, placed.id)?.row} />
        {placed && <Button look="quiet" icon={Trash2} aria-label="Remove" onClick={() => { setOwn(placed); changeFooter((settings) => remove(settings, placed.id)); foot.current!.querySelector<HTMLElement>(".seg button")!.focus(); }}>Remove</Button>}
      </div>
    </div>
  );
}
