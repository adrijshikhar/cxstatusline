import { useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { Search } from "lucide-react";
import { DEFAULT_SETTINGS, type Settings } from "../../../src/types/Settings";
import type { WidgetType } from "../../../src/types/Widget";
import { getWidget } from "../../../src/utils/widgets";
import { describe, WIDGET_PAGES, widgetsOn, type WidgetPage } from "./pages";
import { FooterRows } from "./Rows";
import { sample } from "./sample";
import { useSaid } from "./TakeToCodex";
import type { Lifting, Place } from "./use-lift";
import { fresh } from "./your-footer";

/** What people call it, where neither its name nor its description does. */
const ALSO: Partial<Record<WidgetType, string>> = {
  "free-memory": "ram", "session-clock": "elapsed time duration", "current-working-dir": "folder path directory", "git-root-dir": "repo folder project",
  "git-review": "pull request merge request", "git-changes": "diff added removed", "custom-command": "script shell",
};
const GROUPS = (Object.keys(WIDGET_PAGES) as WidgetPage[]).map((page) => ({
  name: WIDGET_PAGES[page],
  widgets: widgetsOn(page).map((type) => ({
    type,
    name: getWidget(type)!.getDisplayName(),
    words: `${WIDGET_PAGES[page]} ${getWidget(type)!.getDisplayName()} ${getWidget(type)!.getDescription()} ${ALSO[type] ?? ""}`.toLowerCase(),
    look: <FooterRows settings={{ ...DEFAULT_SETTINGS, lines: [[fresh(DEFAULT_SETTINGS, type)]] }} context={sample()} whole />,
  })),
}));

/** The entry beside, above or below this one, as it stands on the screen. */
function neighbor(from: HTMLElement, all: readonly HTMLElement[], key: string): HTMLElement | undefined {
  if (key === "Home") return all[0];
  if (key === "End") return all.at(-1);
  if (key === "ArrowDown" || key === "ArrowUp") return all[all.indexOf(from) + (key === "ArrowDown" ? 1 : -1)];
  const side = { ArrowRight: 1, ArrowLeft: -1 }[key];
  if (!side) return undefined;
  const here = from.getBoundingClientRect();
  const away = (element: HTMLElement): readonly [number, number] => {
    const box = element.getBoundingClientRect();
    return [(box.left - here.left) * side, Math.abs(box.top - here.top)];
  };
  return all.filter((element) => away(element)[0] > here.width / 2).sort((a, b) => away(a)[0] - away(b)[0] || away(a)[1] - away(b)[1])[0];
}

/** Every widget with a sample. A click adds it after the chosen one, and it can be dragged to its place. */
export function WidgetAdder({ settings, lifting, onAdd, search }: { settings: Settings; lifting: Lifting; onAdd(type: WidgetType, to?: Place): number; search: RefObject<HTMLInputElement | null> }): ReactNode {
  const list = useRef<HTMLDivElement>(null);
  const [typed, setTyped] = useState("");
  const [current, setCurrent] = useState<WidgetType>("model");
  /** Where the last one went, said for a moment on its entry. */
  const [added, sayAdded] = useSaid<WidgetType>();
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const groups = GROUPS.map(({ name, widgets }) => ({ name, widgets: widgets.filter((widget) => words.every((word) => widget.words.includes(word))) })).filter(({ widgets }) => widgets.length > 0);
  const shown = groups.flatMap(({ widgets }) => widgets.map(({ type }) => type as WidgetType));
  // One stop for the Tab key, and the arrows go through the list.
  const stop = shown.includes(current) ? current : shown[0];
  /** The default layout has the Session ID under its former name. */
  const rowOf = (type: WidgetType): number => settings.lines.findIndex((row) => row.some((item) => item.type === type || (type === "codex-session-id" && item.type === "claude-session-id")));

  const add = (type: WidgetType, to?: Place): void => sayAdded(type, `Added to row ${onAdd(type, to) + 1}`);

  function onSearchKeyDown(event: KeyboardEvent): void {
    // A key that composes a letter belongs to the input method.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") list.current!.querySelector<HTMLElement>('.st-add[tabindex="0"]')?.focus();
    else if (event.key === "Enter" && !event.repeat && shown.length === 1) add(shown[0]!);
    else return;
    event.preventDefault();
  }

  function onKeyDown(event: KeyboardEvent): void {
    const next = neighbor(event.target as HTMLElement, [...list.current!.querySelectorAll<HTMLElement>(".st-add")], event.key);
    if (!next) return;
    event.preventDefault();
    next.focus();
  }

  return (
    <div className="st-adds">
      <div className="st-head">
        <strong id="st-adds">Add a widget</strong>
        <span className="with-keyboard">A click puts it after the chosen one. Or drag it to its place.</span>
        <label className="st-search"><Search size={16} aria-hidden /><input ref={search} type="search" placeholder="Search" aria-label="Search the widgets" value={typed} onChange={(event) => setTyped(event.target.value)} onKeyDown={onSearchKeyDown} /></label>
      </div>
      <div className="st-list" ref={list} onKeyDown={onKeyDown}>
        {groups.map(({ name, widgets }) => (
          <section key={name}>
            <h3>{name}</h3>
            <ul>
              {widgets.map(({ type, name: label, look }) => {
                const row = rowOf(type);
                return (
                  <li key={type}>
                    <button type="button" className="st-add" aria-label={`Add ${label}`} title={describe(type)} tabIndex={type === stop ? 0 : -1} onFocus={() => setCurrent(type)}
                      onClick={(event) => { if (!lifting.endsDrag(event)) add(type); }} {...lifting.handlers(`add ${type}`, look, (to) => add(type, to))}>
                      <span className="st-name">{label}</span>{added[type] ? <small className="added" aria-hidden>{added[type]}</small> : row >= 0 && <small>Row {row + 1}</small>}{look}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      <p className="st-none" role="status">{groups.length === 0 && "Nothing found. Try “git” or “tokens”."}</p>
    </div>
  );
}
