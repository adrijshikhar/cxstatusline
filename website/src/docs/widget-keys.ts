/**
 * The keys of a widget, as in the editor, with names in plain words. What a key does comes from the widget; the fields
 * that the editor draws in the terminal are described here, because a web page needs its own.
 */
import type { WidgetItem } from "../../../src/types/Widget";
import { customKeybindsFor } from "../../../src/tui/components/items-editor/input-handlers";
import { getLocaleOptions } from "../../../src/utils/locales";
import { cycleNumberStyle } from "../../../src/utils/number-format";
import { getWidgetSpeedWindowSeconds, withWidgetSpeedWindowSeconds } from "../../../src/utils/speed-window";
import { getTimezoneOptions } from "../../../src/utils/timezones";
import { getWidget } from "../../../src/utils/widgets";
import { getEnabledHideStates, setEnabledHideStates } from "../../../src/widgets/shared/hideable";
import { removeMetadataKeys } from "../../../src/widgets/shared/metadata";
import { clearLabel, setLabel } from "../../../src/widgets/shared/raw-or-labeled";
import { getUsageLocale, getUsageTimezone, setUsageLocale, setUsageTimezone } from "../../../src/widgets/shared/usage-display";

const RAW = "toggle-raw-value";

interface Option {
  name: string;
  /** Where the widget keeps it: a key of its metadata, or a field of the item. */
  metadata?: string;
  field?: keyof WidgetItem;
}

const OPTIONS: Record<string, Option> = {
  [RAW]: { name: "Without symbol or label", field: "rawValue" },
  "edit-label": { name: "Label", metadata: "label" },
  "cycle-brackets": { name: "Brackets", metadata: "brackets" },
  "toggle-level-colors": { name: "A color for each level", metadata: "levelColors" },
  "toggle-fish-style": { name: "Short", metadata: "fishStyle" },
  "edit-max-width": { name: "Longest width", field: "maxWidth" },
  "edit-symbol-override": { name: "Symbol", field: "character" },
  "edit-hide-states": { name: "Hide", metadata: "hide" },
  "toggle-link": { name: "Link to your editor", metadata: "linkToIDE" },
  "toggle-progress": { name: "Kind of bar", metadata: "display" },
  "toggle-slider": { name: "Kind of bar", metadata: "display" },
  "cycle-number-style": { name: "Precision", field: "numberFormat" },
  "toggle-inverse": { name: "Used or remaining", metadata: "inverse" },
  "toggle-invert": { name: "Used or remaining", metadata: "invert" },
  "toggle-cache-scope": { name: "Turn or session", metadata: "cacheScopeSession" },
  "edit-window": { name: "Time window", metadata: "windowSeconds" },
  "toggle-compact": { name: "Short time", metadata: "compact" },
  "toggle-date": { name: "Date and time", metadata: "absolute" },
  "toggle-hours": { name: "Only hours", metadata: "hours" },
  "toggle-cursor": { name: "Mark the time", metadata: "cursor" },
  "toggle-hour-format": { name: "12 or 24 hours", metadata: "hour12" },
  "toggle-weekday": { name: "Weekday", metadata: "weekday" },
  "edit-timezone": { name: "Time zone", metadata: "timezone" },
  "edit-locale": { name: "Language", metadata: "locale" },
  "toggle-abbreviate-home": { name: "Home as ~", metadata: "abbreviateHome" },
  "edit-segments": { name: "Last folders", metadata: "segments" },
  "cycle-link": { name: "Link", metadata: "linkTo" },
  "cycle-format": { name: "Format", metadata: "format" },
  "toggle-nerd-font": { name: "Nerd Font icon", metadata: "nerdFont" },
  "edit-text": { name: "Text", field: "customText" },
  "edit-symbol": { name: "Symbol", field: "customSymbol" },
  "edit-command": { name: "Command", field: "commandPath" },
  "edit-refresh": { name: "Run again after", field: "refreshMs" },
  "toggle-preserve": { name: "Keep the command's colors", field: "preserveColors" },
};

export interface Key {
  key: string;
  action: string;
  name: string;
  on: boolean;
}

export interface Field {
  kind: "text" | "number" | "select" | "checks";
  value: string;
  hint: string;
  options?: { value: string; label: string }[];
  set(value: string): WidgetItem;
}

function isOn(item: WidgetItem, { metadata, field }: Option): boolean {
  const value = metadata ? item.metadata?.[metadata] : field && item[field];
  return value !== undefined && value !== false && value !== "false";
}

export function keysOf(item: WidgetItem): Key[] {
  const widget = getWidget(item.type);
  const keys = [...customKeybindsFor(widget, item), ...(widget?.supportsRawValue() ? [{ key: "r", action: RAW }] : [])];
  return keys.map(({ key, action }) => {
    const option = OPTIONS[action];
    // The same switch turns the bar around once there is one.
    const name = action === "toggle-invert" && key === "v" ? "Fill the other way" : option?.name ?? "";
    return { key, action, name, on: option !== undefined && isOn(item, option) };
  });
}

export function press(item: WidgetItem, action: string): WidgetItem {
  if (action === RAW) {
    const { rawValue, ...rest } = item;
    return rawValue ? rest : { ...item, rawValue: true };
  }
  if (action === "cycle-number-style") return cycleNumberStyle(item);
  return getWidget(item.type)?.handleEditorAction?.(action, item) ?? item;
}

/** Without the key when there is no value, as the editor saves it. */
function withField(item: WidgetItem, field: "maxWidth" | "refreshMs" | "character" | "customText" | "customSymbol" | "commandPath", value: string | number | undefined): WidgetItem {
  const { [field]: _, ...rest } = item;
  return value === undefined || value === "" ? rest : { ...rest, [field]: value };
}

const positive = (value: string): number | undefined => {
  const number = Number.parseInt(value, 10);
  return number > 0 ? number : undefined;
};

const named = (options: { value: string; displayName: string }[]) => options.map(({ value, displayName }) => ({ value, label: displayName }));

/** The field a key opens, or undefined when the key changes the widget at once. */
export function fieldFor(item: WidgetItem, action: string): Field | undefined {
  const text = (value: string | undefined, hint: string, set: Field["set"]): Field => ({ kind: "text", value: value ?? "", hint, set });
  const number = (value: number | string | undefined, hint: string, set: Field["set"]): Field => ({ kind: "number", value: String(value ?? ""), hint, set });
  switch (action) {
    case "edit-label": return text(item.metadata?.label, "Your own label. Empty for the usual one.", (value) => (value ? setLabel(item, value) : clearLabel(item)));
    case "edit-symbol-override": return text(item.character, "A character or emoji. Empty for the usual one.", (value) => withField(item, "character", value));
    case "edit-symbol": return text(item.customSymbol, "A character or emoji.", (value) => withField(item, "customSymbol", value));
    case "edit-text": return text(item.customText, "Any text.", (value) => withField(item, "customText", value));
    case "edit-command": return text(item.commandPath, "This page runs no commands. Your terminal does.", (value) => withField(item, "commandPath", value));
    case "edit-max-width": return number(item.maxWidth, "Characters. Empty for no limit.", (value) => withField(item, "maxWidth", positive(value)));
    case "edit-refresh": return number(item.refreshMs, "Milliseconds. Empty to run it for every update.", (value) => withField(item, "refreshMs", positive(value)));
    case "edit-window": return number(getWidgetSpeedWindowSeconds(item) || "", "The last seconds that count, up to 3600. Empty for the whole session.", (value) => {
      const seconds = positive(value);
      return seconds ? withWidgetSpeedWindowSeconds(item, seconds) : removeMetadataKeys(item, ["windowSeconds"]);
    });
    case "edit-segments": return number(item.metadata?.segments, "How many folders to show. Empty for all.", (value) => {
      const count = positive(value);
      if (!count) return dropEmpty(removeMetadataKeys(item, ["segments"]));
      const { metadata } = removeMetadataKeys(item, ["fishStyle"]);
      return { ...item, metadata: { ...metadata, segments: String(count) } };
    });
    case "edit-timezone": return { kind: "select", value: getUsageTimezone(item) ?? "UTC", hint: "", options: named(getTimezoneOptions(getUsageTimezone(item))), set: (value) => setUsageTimezone(item, value) };
    case "edit-locale": {
      const options = named(getLocaleOptions(getUsageLocale(item)));
      return { kind: "select", value: getUsageLocale(item) ?? options[0]!.value, hint: "", options, set: (value) => setUsageLocale(item, value) };
    }
    case "edit-hide-states": {
      const states = getWidget(item.type)?.getHideableStates?.() ?? [];
      return {
        kind: "checks", value: getEnabledHideStates(item, states).join(","), hint: "",
        options: states.map(({ key, label }) => ({ value: key, label })),
        set: (value) => dropEmpty(setEnabledHideStates(item, states, value.split(","))),
      };
    }
    default: return undefined;
  }
}

function dropEmpty(item: WidgetItem): WidgetItem {
  const { metadata, ...rest } = item;
  return metadata ? item : rest;
}
