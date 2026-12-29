/** What the documentation does to a layout: every function takes settings and gives new ones. */
import { DEFAULT_SETTINGS, type Settings } from "../../../src/types/Settings";
import type { WidgetItem } from "../../../src/types/Widget";
import { buildEnabledPowerlineSettings } from "../../../src/utils/powerline-settings";

export const ROWS = 3;
type Row = readonly WidgetItem[];

const isSeparator = ({ type }: WidgetItem): boolean => type === "separator" || type === "flex-separator";
export const widgetsOf = (row: Row): WidgetItem[] => row.filter((item) => !isSeparator(item));

export function find({ lines }: Settings, id: string): { row: number; index: number; item: WidgetItem } | undefined {
  for (const [row, items] of lines.entries()) {
    const index = widgetsOf(items).findIndex((item) => item.id === id);
    if (index >= 0) return { row, index, item: widgetsOf(items)[index]! };
  }
  return undefined;
}

function newId({ lines }: Settings, ...more: WidgetItem[]): string {
  const taken = new Set([...lines.flat(), ...more].map(({ id }) => id));
  let id = 1;
  while (taken.has(String(id))) id++;
  return String(id);
}

function without(row: Row, id: string): WidgetItem[] {
  const at = row.findIndex((item) => item.id === id);
  if (at < 0) return [...row];
  // The plain separator before it goes too, or the one after it when it was the first.
  const separator = row[at - 1]?.type === "separator" ? at - 1 : at === 0 && row[1]?.type === "separator" ? 1 : -1;
  const rest = row.filter((_, index) => index !== at && index !== separator);
  return widgetsOf(rest).length > 0 ? rest : [];
}

function insert(row: Row, item: WidgetItem, index: number, separatorId: string): WidgetItem[] {
  const widgets = widgetsOf(row);
  if (widgets.length === 0) return [...row, item];
  const separator: WidgetItem = { id: separatorId, type: "separator" };
  const next = widgets[index];
  if (!next) return [...row, separator, item];
  const at = row.indexOf(next);
  return [...row.slice(0, at), item, separator, ...row.slice(at)];
}

function setRow(settings: Settings, row: number, items: WidgetItem[]): Settings {
  const lines = Array.from({ length: Math.max(settings.lines.length, row + 1) }, (_, r) => (r === row ? items : settings.lines[r] ?? []));
  return { ...settings, lines };
}

export function remove(settings: Settings, id: string): Settings {
  const at = find(settings, id);
  return at ? setRow(settings, at.row, without(settings.lines[at.row]!, id)) : settings;
}

/** `index` counts the widgets of the row as they are now, the moved one included. */
export function move(settings: Settings, id: string, row: number, index: number): Settings {
  const from = find(settings, id);
  if (!from || (from.row === row && (index === from.index || index === from.index + 1))) return settings;
  const rest = remove(settings, id);
  const to = from.row === row && from.index < index ? index - 1 : index;
  return setRow(rest, row, insert(rest.lines[row] ?? [], from.item, to, newId(settings)));
}

/** Puts the widget at the end of the row, and takes it out of the row where it was. */
export function place(settings: Settings, item: WidgetItem, row: number): Settings {
  const rest = remove(settings, item.id);
  return setRow(rest, row, insert(rest.lines[row] ?? [], item, Infinity, newId(settings, item)));
}

export function replace(settings: Settings, item: WidgetItem): Settings {
  return { ...settings, lines: settings.lines.map((row) => row.map((old) => (old.id === item.id ? item : old))) };
}

/** The row where something came or changed, rather than the one it left. */
export function changedRow(before: Settings, now: Settings): number | undefined {
  const different = now.lines.flatMap((row, i) => (row.length > 0 && JSON.stringify(row) !== JSON.stringify(before.lines[i] ?? []) ? [i] : []));
  const isNew = (item: WidgetItem, row: number): boolean => !(before.lines[row] ?? []).some((old) => JSON.stringify(old) === JSON.stringify(item));
  return different.find((row) => widgetsOf(now.lines[row]!).some((item) => isNew(item, row))) ?? different[0];
}

/**
 * The widget that is new, has other options, or has moved. `widget` is undefined when some only went, and there is no
 * answer when the widgets are as they were.
 */
export function changedWidget(before: Settings, now: Settings): { widget: string | undefined } | undefined {
  const rows = ({ lines }: Settings): WidgetItem[][] => Array.from({ length: Math.max(ROWS, lines.length) }, (_, row) => widgetsOf(lines[row] ?? []));
  const [then, next] = [rows(before), rows(now)];
  if (JSON.stringify(then) === JSON.stringify(next)) return undefined;
  const old = new Map(then.flatMap((items, row) => items.map((item) => [item.id, { row, item }] as const)));
  const all = next.flatMap((items, row) => items.map((item) => ({ row, item })));
  const changed = all.find(({ item }) => JSON.stringify(old.get(item.id)?.item) !== JSON.stringify(item))
    ?? all.find(({ row, item }) => old.get(item.id)!.row !== row);
  if (changed) return { widget: changed.item.id };
  // Moved inside its row: the one without which the two orders are the same, and of two the one that went further.
  for (const [row, items] of next.entries()) {
    const is = items.map(({ id }) => id);
    const remaining = new Set(is);
    const was = (then[row] ?? []).map(({ id }) => id).filter((id) => remaining.has(id));
    const first = is.findIndex((id, i) => id !== was[i]);
    if (first < 0) continue;
    const last = is.findLastIndex((id, i) => id !== was[i]);
    // A single move takes one end of the mismatched range to the other.
    for (const id of [is[first]!, is[last]!]) {
      const rest = was.filter((other) => other !== id);
      if (is.filter((other) => other !== id).every((other, i) => other === rest[i])) return { widget: id };
    }
  }
  return { widget: undefined };
}

export function withTheme(settings: Settings, theme: string): Settings {
  if (!theme && !settings.powerline.enabled) return settings;
  if (!theme) {
    const { defaultPadding, ...rest } = settings;
    // The space around each widget came with the theme.
    return { ...(defaultPadding === " " ? rest : settings), powerline: { ...settings.powerline, enabled: false } };
  }
  // Going from one theme to another keeps the padding the reader may have set.
  const enabled = settings.powerline.enabled ? settings : buildEnabledPowerlineSettings(settings);
  return { ...enabled, powerline: { ...enabled.powerline, theme } };
}

/** Without these a custom widget has nothing to show. */
export const SAMPLE_COMMAND = "kubectl config current-context";
const STARTERS: Partial<Record<WidgetItem["type"], Partial<WidgetItem>>> = {
  "custom-text": { customText: "[PROD]" }, "custom-symbol": { customSymbol: "⚡" }, "custom-command": { commandPath: SAMPLE_COMMAND },
};

/** A widget as a new installation has it, or in its own colour when the default layout does not have it. */
export function fresh(settings: Settings, type: WidgetItem["type"]): WidgetItem {
  const known = DEFAULT_SETTINGS.lines.flat().find((item) => item.type === type);
  return { ...known, ...STARTERS[type], id: newId(settings), type };
}
