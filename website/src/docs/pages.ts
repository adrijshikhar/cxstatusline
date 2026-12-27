/** Where the docs describe a widget. */
import type { WidgetType } from "../../../src/types/Widget";
import { getWidget } from "../../../src/utils/widgets";

type Documented = Exclude<WidgetType, "separator" | "flex-separator">;

const PAGES: Record<Documented, string> = {
  model: "model", "thinking-effort": "model",
  "git-branch": "git", "git-changes": "git", "git-review": "git", "git-root-dir": "git",
  "context-bar": "context", "context-length": "context", "context-window": "context", "context-percentage": "context", "context-percentage-usable": "context",
  "tokens-input": "tokens", "tokens-output": "tokens", "tokens-cached": "tokens", "tokens-total": "tokens", "cache-hit-rate": "tokens",
  "input-speed": "tokens", "output-speed": "tokens", "total-speed": "tokens",
  "five-hour-usage": "usage-limits", "five-hour-reset-timer": "usage-limits", "weekly-usage": "usage-limits", "weekly-reset-timer": "usage-limits",
  "session-clock": "session", "session-name": "session", "claude-session-id": "session", "codex-session-id": "session",
  version: "environment", "sandbox-status": "environment", "current-working-dir": "environment", "terminal-width": "environment", "free-memory": "environment",
  "custom-text": "custom", "custom-symbol": "custom", "custom-command": "custom",
};

/** As Astro makes the id of a heading from its text. */
const anchor = (heading: string): string => heading.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s/g, "-");

export const pageOf = (type: Documented): string => `/docs/widgets/${PAGES[type]}/#${anchor(getWidget(type)!.getDisplayName())}`;

/** "Shows the current git branch name" is written for the editor's list; a page has room for a sentence. */
export const describe = (type: WidgetType): string => {
  const [first] = getWidget(type)!.getDescription().split(/(?<=\.)\s|\n/);
  return `${first!.replace(/\.$/, "").replace("git", "Git")}.`;
};
