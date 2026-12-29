import { CURRENT_VERSION, SettingsSchema, type Settings } from "../types/Settings";
import { WidgetItemSchema, WidgetTypeSchema, type WidgetItem } from "../types/Widget";

export interface ImportPreview {
  settings: Settings;
  omittedTypes: string[];
}

export interface NormalizedImportedItems {
  items: WidgetItem[];
  omittedTypes: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function addOnce(values: string[], value: string): void {
  if (!values.includes(value)) values.push(value);
}

function trimSeparators(items: WidgetItem[]): WidgetItem[] {
  const result: WidgetItem[] = [];
  for (const item of items) {
    if (item.type === "separator" && (!result.length || result.at(-1)?.type === "separator")) continue;
    result.push(item);
  }
  while (result.at(-1)?.type === "separator") result.pop();
  return result;
}

const newId = (): string => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;

/** Schema-filter untrusted rows into the closed Codex widget catalog. A widget can be only its name, and needs no id. */
export function normalizeImportedItems(items: readonly unknown[]): NormalizedImportedItems {
  const accepted: WidgetItem[] = [];
  const omittedTypes: string[] = [];

  for (const entry of items) {
    const raw = typeof entry === "string" ? { type: entry } : entry;
    if (!isRecord(raw) || typeof raw.type !== "string") continue;
    const sourceType = raw.type;
    const type = sourceType;
    if (!WidgetTypeSchema.safeParse(type).success) {
      addOnce(omittedTypes, sourceType);
      continue;
    }
    const parsed = WidgetItemSchema.safeParse({ id: newId(), ...raw, type });
    if (parsed.success) accepted.push(parsed.data);
  }

  return { items: trimSeparators(accepted), omittedTypes };
}

/** Normalize native v2 and pinned ccstatusline presets into a validated v2 preview. */
export function previewImport(raw: unknown): ImportPreview {
  if (!isRecord(raw) || !Array.isArray(raw.lines) || raw.lines.length < 1 || raw.lines.length > 3) {
    throw new Error("A preset must contain one to three lines.");
  }
  if (typeof raw.version === "number" && raw.version > CURRENT_VERSION) throw new Error("This layout is from a newer cxstatusline. Run `cxstatusline update` first.");
  const omittedTypes: string[] = [];
  const lines = raw.lines.map((line) => {
    if (!Array.isArray(line)) throw new Error("Each preset line must be an array.");
    const normalized = normalizeImportedItems(line);
    for (const type of normalized.omittedTypes) addOnce(omittedTypes, type);
    return normalized.items;
  });
  const parsed = SettingsSchema.safeParse({ ...raw, version: CURRENT_VERSION, lines });
  if (!parsed.success) throw new Error(`Invalid preset: ${parsed.error.issues[0]?.message ?? "settings validation failed"}`);
  return { settings: parsed.data, omittedTypes };
}

export function exportPreset(settings: Settings): string {
  return `${JSON.stringify(SettingsSchema.parse(settings), null, 2)}\n`;
}

/**
 * A layout as one short text for `cxstatusline import '…'`: widgets without options are only their name, and what is
 * as usual is left out. No backslash pair and no single quote, so every shell passes it on unchanged between single quotes.
 */
export function exportShort(settings: Settings): string {
  const { version, lines, ...rest } = SettingsSchema.parse(settings);
  const usual: Record<string, unknown> = SettingsSchema.parse({ lines: [[]] });
  // An empty row between two others keeps its place.
  const rows = lines.filter((_, i) => lines.slice(i).some((line) => line.length > 0)).map((line) => line.map(({ id: _, ...item }) => (Object.keys(item).length === 1 ? item.type : item)));
  const changed = Object.entries(rest).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(usual[key]));
  return JSON.stringify({ version, lines: rows.length > 0 ? rows : [[]], ...Object.fromEntries(changed) })
    .replaceAll("\\\\", "\\u005c").replaceAll("'", "\\u0027");
}
