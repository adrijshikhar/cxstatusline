import chalk from "chalk";
import { renderBox, renderHeader, symbols } from "../ui/box";
import { VERSION } from "../version-info";
import type { Check } from "./doctor";

const MARKS: Readonly<Record<Check["level"], string>> = {
  ok: symbols.ok,
  note: symbols.info,
  warn: symbols.warn,
  bad: symbols.fail,
};

/** Continuation lines stay under their text: Codex's own errors run over several. */
const indented = (text: string): string => text.replaceAll("\n", "\n      ");

const counted = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

function renderSummary(checks: readonly Check[]): string {
  const bad = checks.filter((c) => c.level === "bad").length;
  const warnings = checks.filter((c) => c.level === "warn").length;
  const [mark, color, title, detail] = bad > 0
    ? [symbols.fail, chalk.red, `${counted(bad, "issue")} detected`, "The first one above is the cause."]
    : warnings > 0
      ? [symbols.warn, chalk.yellow, counted(warnings, "warning"), "The footer may not look as you expect."]
      : [symbols.ok, chalk.green, "All systems operational", "Statusline is configured and active for OpenAI Codex."];
  return renderBox([`${mark}  ${color.bold(title)}`, `   ${chalk.dim(detail)}`], { borderColor: color, minWidth: 68 });
}

/** chalk itself leaves the colours out when stdout is not a terminal. */
export function formatChecks(checks: readonly Check[]): string {
  const lines = checks.flatMap(({ level, text, fix }) => [
    `    ${MARKS[level]} ${indented(text)}`,
    ...(fix === undefined ? [] : [`      ${chalk.dim(indented(fix))}`]),
  ]);
  return `${[renderHeader("cxstatusline doctor", "Diagnostics & System Health", `v${VERSION}`), "", ...lines, "", renderSummary(checks)].join("\n")}\n`;
}
