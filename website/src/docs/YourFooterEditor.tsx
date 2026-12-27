import { useState, type ReactNode } from "react";
import { SettingsSchema, type Settings } from "../../../src/types/Settings";
import type { WidgetType } from "../../../src/types/Widget";
import { getPowerlineThemes } from "../../../src/utils/colors";
import { WIDGET_MANIFEST } from "../../../src/utils/widget-manifest";
import { getWidget } from "../../../src/utils/widgets";
import { KeyRow } from "./KeyRow";
import { FooterNote, FooterRows, isEmpty } from "./Rows";
import { RowsEditor } from "./RowsEditor";
import { sample } from "./sample";
import { themeName } from "./theme-name";
import { changeFooter, undo, useCanUndo, useYourFooter } from "./use-your-footer";
import { find, fresh, place, remove, replace, widgetsOf, withTheme } from "./your-footer";

const FILE = "cxstatusline.json";

const CATEGORIES = Map.groupBy(
  WIDGET_MANIFEST.filter(({ type }) => type !== "separator" && type !== "flex-separator").map(({ type }) => ({ type, name: getWidget(type)!.getDisplayName(), category: getWidget(type)!.getCategory() })),
  ({ category }) => category,
);

/** What the editor's Import takes: without empty rows at the end, but with at least one. */
export function fileOf(settings: Settings): string {
  const last = settings.lines.findLastIndex((row) => row.length > 0);
  return `${JSON.stringify(SettingsSchema.parse({ ...settings, lines: settings.lines.slice(0, Math.max(1, last + 1)) }), null, 2)}\n`;
}

function Take({ settings }: { settings: Settings }): ReactNode {
  const [copied, setCopied] = useState<"" | "Copied" | "Copying did not work, please download the file">("");
  function download(): void {
    const url = URL.createObjectURL(new Blob([fileOf(settings)], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href: url, download: FILE }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(fileOf(settings));
      setCopied("Copied");
    } catch {
      setCopied("Copying did not work, please download the file");
    }
    setTimeout(() => setCopied(""), 3000);
  }
  return (
    <div className="yf-take not-content">
      <button type="button" className="yf-download" onClick={download}>Download settings</button>
      <button type="button" className="ex-link" onClick={() => void copy()}>Copy settings</button>
      <a className="ex-link" href="/#playground">Open in the full editor</a>
      <span role="status">{copied}</span>
    </div>
  );
}

/** The one place that shows the final footer, arranges it, and gives it away. */
export function YourFooterEditor({ children }: { children?: ReactNode }): ReactNode {
  const settings = useYourFooter();
  const canUndo = useCanUndo();
  const all = settings.lines.flatMap(widgetsOf);
  const [chosen, setChosen] = useState<string>();
  const selected = chosen && find(settings, chosen) ? chosen : all[0]?.id;
  const at = selected ? find(settings, selected) : undefined;
  const theme = settings.powerline.enabled ? settings.powerline.theme ?? "" : "";
  const themes = getPowerlineThemes().filter((name) => name !== "custom" || theme === "custom");

  function add(type: WidgetType): void {
    changeFooter((now) => {
      const item = fresh(now, type);
      setChosen(item.id);
      return place(now, item, at?.row ?? 0);
    });
  }

  return (
    <>
      <div className="ex not-content">
        {isEmpty(settings)
          ? <FooterNote>Your footer is empty. Add a widget below.</FooterNote>
          : <FooterRows settings={settings} context={sample()} about={(columns) => <p className="fr-about">This page has room for {columns} columns. In a terminal of that width, Codex ends a longer row with … too.</p>} />}
        <RowsEditor settings={settings} selected={selected} onSelect={setChosen} />
        {at && (
          <KeyRow key={at.item.id} item={at.item} onChange={(next) => changeFooter((now) => replace(now, next))}>
            <button type="button" className="ex-link yf-remove" onClick={() => changeFooter((now) => remove(now, at.item.id))}>Remove {getWidget(at.item.type)!.getDisplayName()}</button>
          </KeyRow>
        )}
        <div className="ex-foot yf-options">
          <label>Theme <select value={theme} onChange={(event) => changeFooter((now) => withTheme(now, event.target.value))}>
            <option value="">Without Powerline</option>
            {themes.map((name) => <option key={name} value={name}>{themeName(name)}</option>)}
          </select></label>
          <select aria-label="Add a widget" value="" onChange={(event) => add(event.target.value as WidgetType)}>
            <option value="" disabled>Add a widget</option>
            {[...CATEGORIES].map(([category, widgets]) => <optgroup key={category} label={category}>{widgets.map(({ type, name }) => <option key={type} value={type}>{name}</option>)}</optgroup>)}
          </select>
          {canUndo && <button type="button" className="ex-link" onClick={undo}>Undo</button>}
        </div>
      </div>
      {children}
      <Take settings={settings} />
    </>
  );
}
