import chalk from "chalk";
import { getVisibleWidth } from "../utils/ansi";

export interface BoxOptions {
  readonly borderColor?: (s: string) => string;
  readonly minWidth?: number;
}

export const symbols = {
  ok: chalk.green("✔"),
  warn: chalk.yellow("▲"),
  fail: chalk.red("✖"),
  info: chalk.cyan("ℹ"),
};

function splitLines(lines: readonly string[]): string[] {
  return lines.flatMap((l) => l.split("\n"));
}

export function renderBox(lines: readonly string[], options: BoxOptions = {}): string {
  const border = options.borderColor ?? chalk.dim;
  const flatLines = splitLines(lines);
  const minWidth = options.minWidth ?? 60;

  const contentWidth = flatLines.reduce((max, l) => Math.max(max, getVisibleWidth(l)), 0);
  const innerWidth = Math.max(minWidth, contentWidth);

  const topBorder = `${border("╭─")}${border("─".repeat(innerWidth + 2))}${border("─╮")}`;
  const bottomBorder = `${border("╰─")}${border("─".repeat(innerWidth + 2))}${border("─╯")}`;

  const renderedLines: string[] = [topBorder];

  for (const line of flatLines) {
    const pad = " ".repeat(Math.max(0, innerWidth - getVisibleWidth(line)));
    renderedLines.push(`${border("│")}  ${line}${pad}  ${border("│")}`);
  }

  renderedLines.push(bottomBorder);
  return renderedLines.join("\n");
}

export function renderHeader(title: string, subtitle?: string, badge?: string, minWidth = 68): string {
  const border = chalk.cyan;
  const titleVis = getVisibleWidth(title);
  const badgeVis = badge ? getVisibleWidth(badge) : 0;
  const subVis = subtitle ? getVisibleWidth(subtitle) : 0;
  const innerWidth = Math.max(minWidth, titleVis + (badge ? badgeVis + 4 : 0), subVis);

  const topBorder = `${border("╭─")}${border("─".repeat(innerWidth + 2))}${border("─╮")}`;
  const bottomBorder = `${border("╰─")}${border("─".repeat(innerWidth + 2))}${border("─╯")}`;

  const lines: string[] = [topBorder];
  if (badge) {
    const space = " ".repeat(Math.max(2, innerWidth - titleVis - badgeVis));
    lines.push(`${border("│")}  ${chalk.bold.white(title)}${space}${chalk.dim(badge)}  ${border("│")}`);
  } else {
    const space = " ".repeat(Math.max(0, innerWidth - titleVis));
    lines.push(`${border("│")}  ${chalk.bold.white(title)}${space}  ${border("│")}`);
  }
  if (subtitle) {
    const space = " ".repeat(Math.max(0, innerWidth - subVis));
    lines.push(`${border("│")}  ${chalk.dim(subtitle)}${space}  ${border("│")}`);
  }
  lines.push(bottomBorder);
  return lines.join("\n");
}
