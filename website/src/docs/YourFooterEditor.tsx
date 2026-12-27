import { useState, type ReactNode } from "react";
import { DEFAULT_SETTINGS, SettingsSchema, type Settings } from "../../../src/types/Settings";
import type { WidgetType } from "../../../src/types/Widget";
import { getPowerlineThemes } from "../../../src/utils/colors";
import { WIDGET_MANIFEST } from "../../../src/utils/widget-manifest";
import { getWidget } from "../../../src/utils/widgets";
import { KeyRow } from "./KeyRow";
import { PickFrom, PickOne, type ChoiceGroup } from "./Picker";
import { FooterNote, FooterRows, isEmpty } from "./Rows";
import { RowsEditor } from "./RowsEditor";
import { sample } from "./sample";
import { themeName } from "./theme-name";
import { changeFooter, undo, useCanUndo, useYourFooter } from "./use-your-footer";
import { find, fresh, place, remove, replace, widgetsOf, withTheme } from "./your-footer";

const FILE = "cxstatusline.json";

/** Every widget with a sample, in the categories of the editor. */
const WIDGETS: readonly ChoiceGroup[] = [...Map.groupBy(
  // Codex Session ID is there twice, for presets that use its former name.
  WIDGET_MANIFEST.map(({ type }) => type).filter((type) => type !== "separator" && type !== "flex-separator" && type !== "claude-session-id"),
  (type) => getWidget(type)!.getCategory(),
)].map(([label, types]) => ({
  label,
  items: types.map((type) => ({
    value: type,
    label: getWidget(type)!.getDisplayName(),
    sample: <FooterRows settings={{ ...DEFAULT_SETTINGS, lines: [[fresh(DEFAULT_SETTINGS, type)]] }} context={sample()} whole />,
  })),
}));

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
      <button type="button" className="yf-download" disabled={isEmpty(settings)} onClick={download}>Download settings</button>
      <button type="button" className="pk-trigger yf-copy" disabled={isEmpty(settings)} onClick={() => void copy()}>Copy settings</button>
      <a className="ex-link yf-full" href="/#playground">Open in the full editor</a>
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
  const selected = chosen !== undefined && find(settings, chosen) ? chosen : all[0]?.id;
  const at = selected !== undefined ? find(settings, selected) : undefined;
  const theme = settings.powerline.enabled ? settings.powerline.theme || "custom" : "";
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
          : <FooterRows settings={settings} context={sample()} about={(columns) => <p className="fr-about">{columns} columns fit here. Codex cuts a longer row with … in the same way.</p>} />}
        <RowsEditor settings={settings} selected={selected} onSelect={setChosen} />
        {at && (
          <KeyRow key={at.item.id} item={at.item} onChange={(next) => changeFooter((now) => replace(now, next))}>
            <button type="button" className="ex-link yf-remove" onClick={() => changeFooter((now) => remove(now, at.item.id))}>Remove {getWidget(at.item.type)!.getDisplayName()}</button>
          </KeyRow>
        )}
        <div className="ex-foot yf-options">
          <PickOne label="Powerline theme" value={theme} choices={[{ value: "", label: "None" }, ...themes.map((name) => ({ value: name, label: themeName(name) }))]} onChoose={(name) => changeFooter((now) => withTheme(now, name))} />
          <PickFrom label="Add a widget" groups={WIDGETS} onChoose={(type) => add(type as WidgetType)} />
          {canUndo && <button type="button" className="ex-link" onClick={undo}>Undo</button>}
          {JSON.stringify(settings.lines) !== JSON.stringify(DEFAULT_SETTINGS.lines) && <button type="button" className="ex-link" onClick={() => changeFooter(() => DEFAULT_SETTINGS)}>Start again with the default footer</button>}
        </div>
      </div>
      {children}
      <Take settings={settings} />
    </>
  );
}
