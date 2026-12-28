/** The one footer: the same layout, in the same place in the browser, as in the editor on the landing page. */
import { useSyncExternalStore } from "react";
import { DEFAULT_SETTINGS, type Settings } from "../../../src/types/Settings";
import { loadSavedSettings, persistSettings, STORAGE_KEY } from "../settings-store";
import { changedRow, changedWidget, find } from "./your-footer";

const UNDO_STEPS = 100;

let current: Settings | undefined;
/** How it was, and which widget the step from there changed. */
let past: readonly { readonly settings: Settings; readonly widget: string | undefined }[] = [];
let lastRow = 0;
let lastWidget: string | undefined;
/** Whether the browser keeps the layout. If not, it is only here. */
let kept = true;
/** Counts what other pages have changed. */
let fromOutside = 0;
const listeners = new Set<() => void>();
const tell = (): void => listeners.forEach((listener) => listener());

function read(): Settings {
  try { return loadSavedSettings(window.localStorage).settings ?? DEFAULT_SETTINGS; } catch { return DEFAULT_SETTINGS; }
}

/** Notes what changed, and returns the widget. `known` is the one the step was about, where two could be meant. */
function note(before: Settings, now: Settings, known?: string): string | undefined {
  const changed = changedWidget(before, now);
  if (changed) lastWidget = changed.widget !== undefined && known !== undefined && find(now, known) ? known : changed.widget;
  lastRow = (changed && lastWidget !== undefined ? find(now, lastWidget)?.row : undefined) ?? changedRow(before, now) ?? lastRow;
  return changed && lastWidget;
}

function write(settings: Settings): void {
  current = settings;
  // Without storage the footer lasts until the page is left.
  try { current = persistSettings(window.localStorage, settings); kept = true; } catch { kept = false; /* private mode, or full */ }
  tell();
}

function follow(): void {
  const before = current ?? DEFAULT_SETTINGS;
  const next = read();
  if (JSON.stringify(next) === JSON.stringify(before)) return;
  current = next;
  kept = true;
  note(before, next);
  fromOutside++;
  past = [];
  tell();
}

function onStorage({ key }: StorageEvent): void {
  if (key === STORAGE_KEY || key === null) follow();
}
/** The Back button brings a page back as it was, although a later page may have changed the footer. */
function onPageShow({ persisted }: PageTransitionEvent): void {
  if (persisted && kept) follow();
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onPageShow);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pageshow", onPageShow);
  };
}

export const useYourFooter = (): Settings => useSyncExternalStore(subscribe, () => (current ??= read()), () => DEFAULT_SETTINGS);
/** The row that changed last. */
export const useChangedRow = (): number => useSyncExternalStore(subscribe, () => lastRow, () => 0);
/** The widget that is new, moved or has other options since the change before. None after a removal. */
export const useChangedWidget = (): string | undefined => useSyncExternalStore(subscribe, () => lastWidget, () => undefined);
export const useCanUndo = (): boolean => useSyncExternalStore(subscribe, () => past.length > 0, () => false);

export function changeFooter(change: (settings: Settings) => Settings, widget?: string): void {
  const before = (current ??= read());
  const next = change(before);
  // Nothing to take back when nothing is different.
  if (JSON.stringify(next) === JSON.stringify(before)) return;
  past = [...past.slice(1 - UNDO_STEPS), { settings: before, widget: note(before, next, widget) }];
  write(next);
}

/** Where to come back to when something in several steps is given up. */
export const mark = (): { settings: Settings; past: typeof past; fromOutside: number } => ({ settings: current ??= read(), past, fromOutside });
export function goBackTo(then: ReturnType<typeof mark>): void {
  // Not when another tab has changed the footer since.
  if (then.fromOutside !== fromOutside || then.settings === current) return;
  const { settings } = then;
  past = then.past;
  note(current!, settings);
  write(settings);
}

/** Undefined when there was nothing to take back. Otherwise the widget that came back, changed or moved, if one did. */
export function undo(): { widget: string | undefined } | undefined {
  const last = past.at(-1);
  if (!last) return undefined;
  past = past.slice(0, -1);
  const widget = note(current!, last.settings, last.widget);
  write(last.settings);
  return { widget };
}
