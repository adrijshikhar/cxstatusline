/**
 * The keys of a widget, as in the editor, with names in plain words. What a key does comes from the widget; the fields
 * that the editor draws in the terminal are described here, because a web page needs its own.
 */
import type { WidgetItem } from "../../../src/types/Widget";
import { customKeybindsFor } from "../../../src/tui/components/items-editor/input-handlers";
import { getGraphemes } from "../../../src/widgets/shared/text-cursor";
import { getLocaleOptions } from "../../../src/utils/locales";
import { cycleNumberStyle } from "../../../src/utils/number-format";
import { getWidgetSpeedWindowSeconds, withWidgetSpeedWindowSeconds } from "../../../src/utils/speed-window";
import { getTimezoneOptions } from "../../../src/utils/timezones";
import { getWidget } from "../../../src/utils/widgets";
import { getEnabledHideStates, setEnabledHideStates } from "../../../src/widgets/shared/hideable";
import { removeMetadataKeys } from "../../../src/widgets/shared/metadata";
import { clearLabel, getLabel, setLabel } from "../../../src/widgets/shared/raw-or-labeled";
import { getUsageLocale, getUsageTimezone, setUsageLocale, setUsageTimezone } from "../../../src/widgets/shared/usage-display";

const RAW = "toggle-raw-value";
const HIDE = "edit-hide-states";
/** Every widget has one reason to hide, so its key switches it on and off instead of opening a list. */
const HIDES: Record<string, string> = {
  "when not in a git repo": "Hide outside a repository",
  "when value is zero": "Hide when zero",
  "when under 1 minute": "Hide in the first minute",
  "when there is no speed data (—)": "Hide without data",
  "when usage data is unavailable": "Hide without data",
  "when merge target is hidden": "Hide when its neighbor hides",
};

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
  [HIDE]: { name: "Hide", metadata: "hide" },
  "toggle-link": { name: "Link to your editor", metadata: "linkToIDE" },
  "toggle-progress": { name: "Kind of bar", metadata: "display" },
  "toggle-slider": { name: "Kind of bar", metadata: "display" },
  "cycle-number-style": { name: "Number style", field: "numberFormat" },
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
  kind: "text" | "number" | "select";
  /** When a key opens several fields. */
  name?: string;
  value: string;
  /** The field shows what the widget has on its own. `clear` goes back to that; emptying the field is a choice too: none. */
  usual?: boolean;
  clear?: () => WidgetItem;
  hint: string;
  /** What is wrong with a value that the widget does not take. */
  problem?(value: string): string | undefined;
  /** `words` are what an option is also found by. */
  options?: { value: string; label: string; words?(): string }[];
  set(value: string): WidgetItem;
}

function isOn(item: WidgetItem, { metadata, field }: Option): boolean {
  if (field === "character") return (SYMBOLS[item.type] ?? []).some(({ id }) => ownSymbol(item, id) !== undefined);
  const value = metadata ? item.metadata?.[metadata] : field && item[field];
  // Going once through the kinds of bar ends at "time", which is no bar.
  return value !== undefined && value !== false && value !== "false" && !(metadata === "display" && value === "time");
}

export function keysOf(item: WidgetItem): Key[] {
  const widget = getWidget(item.type);
  const keys = [...customKeybindsFor(widget, item), ...(widget?.supportsRawValue() ? [{ key: "r", action: RAW }] : [])];
  return keys.map(({ key, action }) => {
    const option = OPTIONS[action];
    // The same switch turns the bar around once there is one.
    const name = action === "toggle-invert" && key === "v" ? "Fill the other way"
      : action === HIDE ? HIDES[widget!.getHideableStates!()[0]!.label]!
      : option?.name ?? "";
    const on = action === HIDE ? getEnabledHideStates(item, widget!.getHideableStates!()).length > 0 : option !== undefined && isOn(item, option);
    return { key, action, name, on };
  });
}

export function press(item: WidgetItem, action: string): WidgetItem {
  if (action === RAW) {
    const { rawValue, ...rest } = item;
    return rawValue ? rest : { ...item, rawValue: true };
  }
  if (action === "cycle-number-style") return cycleNumberStyle(item);
  if (action === HIDE) {
    const states = getWidget(item.type)!.getHideableStates!();
    return dropEmpty(setEnabledHideStates(item, states, getEnabledHideStates(item, states).length > 0 ? [] : [states[0]!.key]));
  }
  return getWidget(item.type)?.handleEditorAction?.(action, item) ?? item;
}

/** Without the key when there is no value, as the editor saves it. */
function withField(item: WidgetItem, field: "maxWidth" | "refreshMs" | "character" | "customText" | "customSymbol" | "commandPath", value: string | number | undefined): WidgetItem {
  const { [field]: _, ...rest } = item;
  return value === undefined || value === "" ? rest : { ...rest, [field]: value };
}

/** From a second to a day. */
const REFRESH_MS: [number, number] = [1000, 86_400_000];

const positive = (value: string): number | undefined => {
  const number = Number.parseInt(value, 10);
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
};

/** One character, as in the editor: what is typed behind the old one takes its place. */
function oneSymbol(value: string, old: string): string {
  const symbols = getGraphemes(value);
  return (symbols.length > 1 && symbols[0] === old ? symbols[1] : symbols[0]) ?? "";
}

/** The symbols of a widget with their usual character: a field of the item, or keys of its metadata. */
const SYMBOLS: Partial<Record<WidgetItem["type"], { id: string; name?: string; usual: string }[]>> = {
  "git-branch": [{ id: "character", usual: "⎇" }],
  "current-working-dir": [{ id: "character", usual: "" }],
  "git-changes": [{ id: "symbolInsertions", name: "Added lines", usual: "+" }, { id: "symbolDeletions", name: "Removed lines", usual: "-" }],
};

const ownSymbol = (item: WidgetItem, id: string): string | undefined => (id === "character" ? item.character : item.metadata?.[id]);

function symbolField(item: WidgetItem, { id, name, usual }: { id: string; name?: string; usual: string }): Field {
  const own = ownSymbol(item, id);
  const value = own ?? usual;
  const clear = (): WidgetItem => {
    if (id !== "character") return dropEmpty(removeMetadataKeys(item, [id]));
    const { character: _, ...rest } = item;
    return rest;
  };
  return {
    kind: "text", name, value, hint: "A character or emoji. Empty for none.",
    usual: own === undefined,
    clear,
    set: (typed) => {
      const symbol = oneSymbol(typed, value);
      // As the editor does it, the usual symbol is not written down.
      if (symbol === usual) return clear();
      return id === "character" ? { ...item, character: symbol } : { ...item, metadata: { ...item.metadata, [id]: symbol } };
    },
  };
}

const named = (options: { value: string; displayName: string }[]) => options.map(({ value, displayName }) => ({ value, label: displayName }));

/** Cities the browsers still list under an old name. */
const NOW_CALLED: Record<string, string> = {
  "Africa/Asmera": "Asmara", "America/Coral_Harbour": "Atikokan", "America/Godthab": "Nuuk", "Asia/Calcutta": "Kolkata", "Asia/Katmandu": "Kathmandu",
  "Asia/Rangoon": "Yangon", "Asia/Saigon": "Ho Chi Minh", "Atlantic/Faeroe": "Faroe", "Europe/Kiev": "Kyiv", "Pacific/Enderbury": "Kanton",
  "Pacific/Ponape": "Pohnpei", "Pacific/Truk": "Chuuk",
};
const zoneWords = new Map<string, string>();
/** What a time zone is also found by: its name in English, such as "India Standard Time", and its city's new name. */
export function wordsOfZone(zone: string): string {
  let words = zoneWords.get(zone);
  if (words === undefined) {
    let long = "";
    // "local" is no zone.
    try { long = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "long" }).formatToParts().find(({ type }) => type === "timeZoneName")?.value ?? ""; } catch { /* found by its name only */ }
    // Also without what changes with the season: "Eastern Time".
    const always = long.replace(/ (Standard|Daylight|Summer)(?= Time)/, "");
    zoneWords.set(zone, (words = `${long} ${always === long ? "" : always} ${NOW_CALLED[zone] ?? ""}`.trim()));
  }
  return words;
}

/** The fields a key opens. None when the key changes the widget at once. */
export function fieldsFor(item: WidgetItem, action: string): Field[] {
  if (action === "edit-symbol-override") return (SYMBOLS[item.type] ?? []).map((symbol) => symbolField(item, symbol));
  const field = fieldFor(item, action);
  return field ? [field] : [];
}

function fieldFor(item: WidgetItem, action: string): Field | undefined {
  const text = (value: string | undefined, hint: string, set: Field["set"]): Field => ({ kind: "text", value: value ?? "", hint, set });
  const number = (value: number | string | undefined, hint: string, set: Field["set"], [least, most] = [1, Number.MAX_SAFE_INTEGER]): Field => ({
    kind: "number", value: String(value ?? ""), hint, set,
    problem: (typed) => (typed === "" ? undefined : Number(typed) < least ? `At least ${least}` : Number(typed) > most ? `At most ${most}` : undefined),
  });
  switch (action) {
    case "edit-label": {
      const usual = getWidget(item.type)?.getLabelPrefix?.(item) ?? "";
      return {
        kind: "text", value: getLabel(item, usual), hint: "Your own label. Empty for none.", set: (value) => setLabel(item, value),
        usual: item.metadata?.label === undefined, clear: () => dropEmpty(clearLabel(item)),
      };
    }
    case "edit-symbol": return text(item.customSymbol, "A character or emoji.", (value) => withField(item, "customSymbol", oneSymbol(value, item.customSymbol ?? "")));
    case "edit-text": return text(item.customText, "Any text.", (value) => withField(item, "customText", value));
    case "edit-command": return text(item.commandPath, "This page runs no commands. Your terminal does.", (value) => withField(item, "commandPath", value));
    case "edit-max-width": return number(item.maxWidth, "Characters. Empty for no limit.", (value) => withField(item, "maxWidth", positive(value)));
    case "edit-refresh": return number(item.refreshMs, "Milliseconds, at least 1000. Empty: when the session changes, or once a minute.", (value) => withField(item, "refreshMs", positive(value)), REFRESH_MS);
    case "edit-window": return number(getWidgetSpeedWindowSeconds(item) || "", "The last seconds that count, up to 3600. Empty for the whole session. This page always shows the session.", (value) => {
      const seconds = positive(value);
      return seconds ? withWidgetSpeedWindowSeconds(item, seconds) : removeMetadataKeys(item, ["windowSeconds"]);
    }, [0, 3600]);
    case "edit-segments": return number(item.metadata?.segments, "How many folders to show. Empty for all.", (value) => {
      const count = positive(value);
      if (!count) return dropEmpty(removeMetadataKeys(item, ["segments"]));
      const { metadata } = removeMetadataKeys(item, ["fishStyle"]);
      return { ...item, metadata: { ...metadata, segments: String(count) } };
    });
    case "edit-timezone": return { kind: "select", value: getUsageTimezone(item) ?? "UTC", hint: "", options: named(getTimezoneOptions(getUsageTimezone(item))).map((option) => ({ ...option, words: () => wordsOfZone(option.value) })), set: (value) => setUsageTimezone(item, value) };
    case "edit-locale": {
      const options = named(getLocaleOptions(getUsageLocale(item)));
      return { kind: "select", value: getUsageLocale(item) ?? options[0]!.value, hint: "", options, set: (value) => setUsageLocale(item, value) };
    }
    default: return undefined;
  }
}

/** Every place the fields of a key write to: fields of the item, and keys of its metadata. */
function placesOf(item: WidgetItem, action: string): { fields: string[]; metadata: string[] } {
  if (action === "edit-symbol-override") {
    const ids = (SYMBOLS[item.type] ?? []).map(({ id }) => id);
    return { fields: ids.filter((id) => id === "character"), metadata: ids.filter((id) => id !== "character") };
  }
  const { field, metadata } = OPTIONS[action]!;
  // A number of folders takes the short form away.
  return { fields: field ? [field] : [], metadata: action === "edit-segments" ? ["segments", "fishStyle"] : metadata ? [metadata] : [] };
}

/** Puts back what a key opened, as it was `before`, on the widget as it is now. */
export function restore(item: WidgetItem, action: string, before: WidgetItem): WidgetItem {
  const { fields, metadata } = placesOf(item, action);
  const take = (now: object = {}, then: object = {}, keys: readonly string[]) => ({
    ...Object.fromEntries(Object.entries(now).filter(([key]) => !keys.includes(key))),
    ...Object.fromEntries(Object.entries(then).filter(([key]) => keys.includes(key))),
  });
  const values = take(item.metadata, before.metadata, metadata);
  const { metadata: _, ...rest } = take(item, before, fields) as WidgetItem;
  return Object.keys(values).length > 0 ? { ...rest, metadata: values } : rest;
}

function dropEmpty(item: WidgetItem): WidgetItem {
  const { metadata, ...rest } = item;
  return metadata ? item : rest;
}
