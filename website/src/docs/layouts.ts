/** Layouts to start from. */
import { DEFAULT_SETTINGS, type Settings } from "../../../src/types/Settings";
import type { WidgetType } from "../../../src/types/Widget";
import { fresh, place } from "./your-footer";

const ROWS_OF: Record<string, readonly (readonly WidgetType[])[]> = {
  "One row": [["model", "context-percentage", "git-branch"]],
  Limits: [["model", "thinking-effort", "context-bar"], ["five-hour-usage", "five-hour-reset-timer", "weekly-usage", "weekly-reset-timer"]],
  Git: [["current-working-dir", "git-branch", "git-changes", "git-review"], ["model", "context-percentage", "weekly-usage"]],
  Empty: [],
};
export const LAYOUTS: readonly string[] = ["Default", ...Object.keys(ROWS_OF)];

const EMPTY: Settings = { ...DEFAULT_SETTINGS, lines: [[]] };
export function layoutOf(name: string): Settings {
  const rows = ROWS_OF[name];
  if (!rows) return DEFAULT_SETTINGS;
  return rows.reduce((settings, types, row) => types.reduce((now, type) => place(now, fresh(now, type), row), settings), EMPTY);
}

/** A layout says which widgets there are. The theme stays, with the space it puts around them. */
export const startFrom = (name: string, { powerline, defaultPadding }: Settings): Settings =>
  ({ ...layoutOf(name), ...(powerline.enabled && { powerline, ...(defaultPadding !== undefined && { defaultPadding }) }) });

/** Without the ids, which say nothing about how a footer looks. */
const plain = ({ lines }: Settings): string => JSON.stringify(lines.slice(0, lines.findLastIndex((row) => row.length > 0) + 1).map((row) => row.map(({ id: _, ...item }) => item)));
const PLAIN = new Map(LAYOUTS.map((name) => [plain(layoutOf(name)), name]));
export const nameOfLayout = (settings: Settings): string | undefined => PLAIN.get(plain(settings));
