/** Where the docs describe a widget. */
import type { WidgetType } from "../../../src/types/Widget";
import { getWidget } from "../../../src/utils/widgets";

type Documented = Exclude<WidgetType, "separator" | "flex-separator">;

const PAGES = {
  model: ["model", "thinking-effort"],
  git: ["git-branch", "git-changes", "git-review", "git-root-dir"],
  context: ["context-bar", "context-length", "context-window", "context-percentage", "context-percentage-usable"],
  tokens: ["tokens-input", "tokens-output", "tokens-cached", "tokens-total", "cache-hit-rate", "input-speed", "output-speed", "total-speed"],
  "usage-limits": ["weekly-usage", "weekly-reset-timer", "five-hour-usage", "five-hour-reset-timer"],
  // The former name of Codex Session ID is not here: presets use it, and pageOf knows it.
  session: ["session-clock", "session-name", "codex-session-id"],
  environment: ["current-working-dir", "sandbox-status", "version", "free-memory", "terminal-width"],
  custom: ["custom-text", "custom-symbol", "custom-command"],
} as const satisfies Record<string, readonly Documented[]>;
export type WidgetPage = keyof typeof PAGES;

/** The names of the pages in the sidebar. */
export const WIDGET_PAGES: Record<WidgetPage, string> = {
  model: "Model and thinking", git: "Git", context: "Context", tokens: "Tokens and speed", "usage-limits": "Usage limits",
  session: "Session", environment: "Environment", custom: "Your own text and commands",
};
export const widgetsOn = (page: WidgetPage): readonly Documented[] => PAGES[page];

/** As Astro makes the id of a heading from its text. */
const anchor = (heading: string): string => heading.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s/g, "-");

export function pageOf(type: Documented): string {
  const page = (Object.keys(PAGES) as WidgetPage[]).find((name) => widgetsOn(name).includes(type)) ?? "session";
  return `/docs/widgets/${page}/#${anchor(getWidget(type)!.getDisplayName())}`;
}

/** "Shows the current git branch name" is written for the editor's list; a page has room for a sentence. */
export const describe = (type: WidgetType): string => {
  const [first] = getWidget(type)!.getDescription().split(/(?<=\.)\s|\n/);
  return `${first!.replace(/\.$/, "").replace("git", "Git")}.`;
};
