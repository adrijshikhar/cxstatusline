import { useRef, useState, type ReactNode } from "react";
import { Check, Copy, Download, RotateCcw, Trash2, Undo2 } from "lucide-react";
import { DEFAULT_SETTINGS, SettingsSchema, type Settings } from "../../../src/types/Settings";
import type { WidgetType } from "../../../src/types/Widget";
import { getPowerlineThemes } from "../../../src/utils/colors";
import { getWidget } from "../../../src/utils/widgets";
import { Button, Go } from "./Button";
import { KeyRow } from "./KeyRow";
import { PickFrom, PickOne, type ChoiceGroup } from "./Picker";
import { WIDGET_PAGES, widgetsOn, type WidgetPage } from "./pages";
import { FooterNote, FooterRows, isEmpty } from "./Rows";
import { nameOf, RowsEditor } from "./RowsEditor";
import { sample } from "./sample";
import { themeName } from "./theme-name";
import { changeFooter, undo, useCanUndo, useYourFooter } from "./use-your-footer";
import { find, fresh, place, remove, replace, widgetsOf, withTheme } from "./your-footer";

const FILE = "cxstatusline.json";

/** Every widget with a sample, in the groups of the sidebar. */
const WIDGETS: readonly ChoiceGroup[] = (Object.keys(WIDGET_PAGES) as WidgetPage[]).map((page) => ({
  label: WIDGET_PAGES[page],
  items: widgetsOn(page).map((type) => ({
    value: type,
    label: getWidget(type)!.getDisplayName(),
    sample: <FooterRows settings={{ ...DEFAULT_SETTINGS, lines: [[fresh(DEFAULT_SETTINGS, type)]] }} context={sample()} whole />,
  })),
}));
/** How long a button says what it has done. */
const SAID_MS = 1500;

/** What the editor's Import takes: without empty rows at the end, but with at least one. */
export function fileOf(settings: Settings): string {
  const last = settings.lines.findLastIndex((row) => row.length > 0);
  return `${JSON.stringify(SettingsSchema.parse({ ...settings, lines: settings.lines.slice(0, Math.max(1, last + 1)) }), null, 2)}\n`;
}

function Take({ settings }: { settings: Settings }): ReactNode {
  const [said, setSaid] = useState<{ download?: string; copy?: string }>({});
  const empty = isEmpty(settings);
  function say(what: typeof said): void {
    setSaid(what);
    setTimeout(() => setSaid((now) => (now === what ? {} : now)), SAID_MS);
  }
  function download(): void {
    const url = URL.createObjectURL(new Blob([fileOf(settings)], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href: url, download: FILE }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    say({ download: `Downloaded ${FILE}` });
  }
  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(fileOf(settings));
      say({ copy: "Copied" });
    } catch {
      say({ copy: "Not copied, please download" });
    }
  }
  return (
    <div className="yf-take not-content">
      <Button look="main" icon={said.download ? Check : Download} disabled={empty} onClick={download}>{said.download ?? "Download settings"}</Button>
      <Button icon={said.copy === "Copied" ? Check : Copy} disabled={empty} onClick={() => void copy()}>{said.copy ?? "Copy settings"}</Button>
      {empty ? <span>Add a widget first.</span> : <span className="yf-full"><Go href="/#playground">Open in the full editor</Go></span>}
      <span className="sr-only" role="status">{said.download ?? said.copy}</span>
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

  const focusRow = useRef(false);
  const tools = useRef<HTMLDivElement>(null);
  const [said, setSaid] = useState("");

  /** The next widget gets the focus, or the way to a new one. */
  function take(id: string): void {
    const next = all[all.findIndex((item) => item.id === id) + 1] ?? all.at(-2);
    setSaid(`${nameOf(find(settings, id)!.item)} removed, ${all.length - 1} left`);
    changeFooter((now) => remove(now, id));
    setChosen(next?.id);
    if (next) focusRow.current = true;
    else tools.current!.querySelector<HTMLElement>(".pk-add")!.focus();
  }
  function add(type: WidgetType): void {
    changeFooter((now) => {
      const item = fresh(now, type);
      setChosen(item.id);
      return place(now, item, at?.row ?? 0);
    });
  }

  return (
    <>
      <div className="ex yf not-content" data-pagefind-ignore>
        {isEmpty(settings)
          ? <FooterNote>Your footer is empty. Add a widget below.</FooterNote>
          : <FooterRows settings={settings} context={sample()} about={(columns) => <p className="fr-about">{columns} columns fit here. Codex cuts a longer row with … in the same way.</p>} />}
        <p className="sr-only" aria-live="polite">{said}</p>
        <div className="yf-tools" ref={tools}>
          <PickFrom label="Add a widget" groups={WIDGETS} nothing="Nothing found. Try “git” or “tokens”." onChoose={(type) => add(type as WidgetType)} />
          <PickOne label="Powerline theme" value={theme} choices={[{ value: "", label: "None" }, ...themes.map((name) => ({ value: name, label: themeName(name) }))]} onChoose={(name) => changeFooter((now) => withTheme(now, name))} />
          <div className="yf-back">
            <Button look="quiet" icon={Undo2} idle={!canUndo} onClick={undo}>Undo</Button>
            <Button look="quiet" icon={RotateCcw} idle={JSON.stringify(settings) === JSON.stringify(DEFAULT_SETTINGS)} onClick={() => changeFooter(() => DEFAULT_SETTINGS)}>Reset to default</Button>
          </div>
        </div>
        <RowsEditor settings={settings} selected={selected} onSelect={setChosen} onRemove={take} focusNext={focusRow} />
        {at && (
          <KeyRow key={at.item.id} item={at.item} onChange={(next) => changeFooter((now) => replace(now, next))}>
            <Button look="quiet" icon={Trash2} aria-label={`Remove ${getWidget(at.item.type)!.getDisplayName()}`} onClick={() => take(at.item.id)}>Remove</Button>
          </KeyRow>
        )}
      </div>
      {children}
      <Take settings={settings} />
    </>
  );
}
