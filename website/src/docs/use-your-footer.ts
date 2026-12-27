/** The one footer: the same layout, in the same place in the browser, as in the editor on the landing page. */
import { useSyncExternalStore } from "react";
import { DEFAULT_SETTINGS, type Settings } from "../../../src/types/Settings";
import { loadSavedSettings, persistSettings, STORAGE_KEY } from "../settings-store";

const UNDO_STEPS = 100;

let current: Settings | undefined;
let past: readonly Settings[] = [];
const listeners = new Set<() => void>();
const tell = (): void => listeners.forEach((listener) => listener());

function read(): Settings {
  try { return loadSavedSettings(window.localStorage).settings ?? DEFAULT_SETTINGS; } catch { return DEFAULT_SETTINGS; }
}

function write(settings: Settings): void {
  current = settings;
  // Without storage the footer lasts until the page is left.
  try { current = persistSettings(window.localStorage, settings); } catch { /* private mode, or full */ }
  tell();
}

function onStorage(event: StorageEvent): void {
  if (event.key !== STORAGE_KEY && event.key !== null) return;
  current = undefined;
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
export const useCanUndo = (): boolean => useSyncExternalStore(subscribe, () => past.length > 0, () => false);

export function changeFooter(change: (settings: Settings) => Settings): void {
  const before = (current ??= read());
  const next = change(before);
  if (next === before) return;
  past = [...past.slice(1 - UNDO_STEPS), before];
  write(next);
}

export function undo(): void {
  const before = past.at(-1);
  if (!before) return;
  past = past.slice(0, -1);
  write(before);
}
