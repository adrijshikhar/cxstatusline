import { useState, type ReactNode } from "react";
import { DEFAULT_SETTINGS, type Settings } from "../../../src/types/Settings";
import type { WidgetItem, WidgetType } from "../../../src/types/Widget";
import { renderStatusLines } from "../../../src/utils/renderer";
import { getWidget } from "../../../src/utils/widgets";
import { KeyRow } from "./KeyRow";
import { Rows } from "./Rows";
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
    <span className="ex-rows" role="group" aria-label="Row of your footer">
      <span className={row === undefined ? undefined : "ex-in"}>{row === undefined ? "Add to your footer, row" : "In your footer, row"}</span>
      {Array.from({ length: ROWS }, (_, r) => (
        <button key={r} type="button" aria-pressed={row === r} aria-label={`Row ${r + 1}`} onClick={() => row !== r && changeFooter((settings) => place(settings, row === undefined ? { ...item, id: fresh(settings, item.type).id } : item, r))}>{r + 1}</button>
      ))}
    </span>
  );
}

/** One widget: how it looks, its keys as in the editor, and its place in the reader's footer. */
export function Example({ type }: { type: WidgetType }): ReactNode {
  const yours = useYourFooter();
  const placed = yours.lines.flat().find((item) => item.type === type);
  const [own, setOwn] = useState(() => fresh(DEFAULT_SETTINGS, type));
  const [missing, setMissing] = useState(false);
  const item = placed ?? own;
  const situation = situationOf(type);
  const context = sample(missing ? situation : undefined);
  // The renderer writes "codex" when no widget has anything to show.
  const hidden = renderStatusLines(only(item), context).join("") === "codex";

  return (
    <div className="ex not-content">
      <div className="fr">{hidden ? <span className="fr-note">Hidden: this widget shows nothing here.</span> : <Rows settings={only(item)} context={context} />}</div>
      <KeyRow item={item} onChange={(next) => (placed ? changeFooter((settings) => replace(settings, next)) : setOwn(next))} />
      <div className="ex-foot">
        {situation && <button type="button" className="ex-link" onClick={() => setMissing(!missing)}>{missing ? "Show it with data again" : `Show it ${SITUATIONS[situation]}`}</button>}
        <RowButtons item={item} row={placed && find(yours, placed.id)?.row} />
        {placed && <button type="button" className="ex-link" onClick={() => { setOwn(placed); changeFooter((settings) => remove(settings, placed.id)); }}>Remove</button>}
      </div>
    </div>
  );
}
