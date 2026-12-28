/** The one footer: the same layout, in the same place in the browser, as in the editor on the landing page. */
import { useSyncExternalStore } from "react";
import { DEFAULT_SETTINGS, type Settings } from "../../../src/types/Settings";
import { loadSavedSettings, persistSettings, STORAGE_KEY } from "../settings-store";
import { changedRow } from "./your-footer";

const UNDO_STEPS = 100;

let current: Settings | undefined;
let past: readonly Settings[] = [];
let lastRow = 0;
/** Counts what other tabs have changed. */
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
  try { current = persistSettings(window.localStorage, settings); } catch { /* private mode, or full */ }
  tell();
}

function onStorage(event: StorageEvent): void {
  if (event.key !== STORAGE_KEY && event.key !== null) return;
  const before = current ?? DEFAULT_SETTINGS;
  current = read();
  lastRow = changedRow(before, current) ?? lastRow;
  fromOutside++;
  past = [];
  tell();
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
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

export function undo(): void {
  const before = past.at(-1);
  if (!before) return;
  past = past.slice(0, -1);
  write(before);
}
