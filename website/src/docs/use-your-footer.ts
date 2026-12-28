/** The one footer: the same layout, in the same place in the browser, as in the editor on the landing page. */
import { useSyncExternalStore } from "react";
import { DEFAULT_SETTINGS, type Settings } from "../../../src/types/Settings";
import { loadSavedSettings, persistSettings, STORAGE_KEY } from "../settings-store";
import { changedRow } from "./your-footer";

const UNDO_STEPS = 100;

let current: Settings | undefined;
let past: readonly Settings[] = [];
let lastRow = 0;
/** Whether the browser keeps the layout. If not, it is only here. */
let kept = true;
/** Counts what other pages have changed. */
let fromOutside = 0;
const listeners = new Set<() => void>();
const tell = (): void => listeners.forEach((listener) => listener());

function read(): Settings {
  try { return loadSavedSettings(window.localStorage).settings ?? DEFAULT_SETTINGS; } catch { return DEFAULT_SETTINGS; }
}

function write(settings: Settings): void {
  lastRow = changedRow(current ?? read(), settings) ?? lastRow;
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
  lastRow = changedRow(before, next) ?? lastRow;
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
export const useCanUndo = (): boolean => useSyncExternalStore(subscribe, () => past.length > 0, () => false);

export function changeFooter(change: (settings: Settings) => Settings): void {
  const before = (current ??= read());
  const next = change(before);
  // Nothing to take back when nothing is different.
  if (JSON.stringify(next) === JSON.stringify(before)) return;
  past = [...past.slice(1 - UNDO_STEPS), before];
  write(next);
}

/** Where to come back to when something in several steps is given up. */
export const mark = (): { settings: Settings; past: readonly Settings[]; fromOutside: number } => ({ settings: current ??= read(), past, fromOutside });
export function goBackTo(then: ReturnType<typeof mark>): void {
  // Not when another tab has changed the footer since.
  if (then.fromOutside !== fromOutside || then.settings === current) return;
  const { settings } = then;
  past = then.past;
  write(settings);
}

/** Says whether there was something to take back. */
export function undo(): boolean {
  const before = past.at(-1);
  if (!before) return false;
  past = past.slice(0, -1);
  write(before);
  return true;
}
