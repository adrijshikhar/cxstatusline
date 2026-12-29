/**
 * Everything cxstatusline offers, written out. A test that fails here says that a feature was removed or renamed:
 * change the list only when the owner wants that. New features get a line of their own.
 */
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { buildMainMenuItems } from "../src/tui/components/MainMenu";
import { buildPowerlineSetupMenuItems } from "../src/tui/components/PowerlineSetup";
import { TERMINAL_WIDTH_OPTIONS } from "../src/tui/components/TerminalWidthMenu";
import { NUMBER_STYLES } from "../src/types/NumberFormat";
import { PowerlineConfigSchema } from "../src/types/PowerlineConfig";
import { DEFAULT_SETTINGS, SettingsSchema } from "../src/types/Settings";
import { WidgetItemSchema } from "../src/types/Widget";
import { getPowerlineThemes } from "../src/utils/colors";
import { WIDGET_MANIFEST } from "../src/utils/widget-manifest";
import { getWidget } from "../src/utils/widgets";
import { tmpEnv } from "./helpers";

/** Type, name, its own keys in the editor, when it can hide, and what the editor offers for it. */
const WIDGETS = [
  ["separator", "Separator", "", "", ""],
  ["flex-separator", "Separator", "", "", ""],
  ["model", "Model", "", "", "raw colors"],
  ["thinking-effort", "Thinking Effort", "(b)rackets (l)evel colors", "", "raw colors"],
  ["git-branch", "Git Branch", "(f)ish style (w)idth (g)lyph", "no-git", "raw colors editor"],
  ["git-changes", "Git Changes", "(g)lyph", "no-git", "colors editor"],
  ["git-review", "Git PR/MR", "", "", "raw colors"],
  ["git-root-dir", "Git Root Dir", "IDE (l)ink (w)idth", "no-git", "colors editor"],
  ["context-bar", "Context Bar", "(p)rogress toggle", "", "raw numbers colors"],
  ["context-length", "Context Length", "", "", "raw numbers colors"],
  ["context-window", "Context Window", "", "", "raw numbers colors"],
  ["context-percentage", "Context %", "(u)sed/remaining (p)rogress toggle", "", "raw numbers colors"],
  ["context-percentage-usable", "Context % (usable)", "(u)sed/remaining (p)rogress toggle", "", "raw numbers colors"],
  ["tokens-input", "Tokens Input", "", "zero", "raw numbers colors"],
  ["tokens-output", "Tokens Output", "", "zero", "raw numbers colors"],
  ["tokens-cached", "Tokens Cached", "", "zero", "raw numbers colors"],
  ["tokens-total", "Tokens Total", "", "zero", "raw numbers colors"],
  ["cache-hit-rate", "Cache Hit Rate", "(t)urn/session", "zero", "raw numbers colors"],
  ["input-speed", "Input Speed", "(w)indow", "no-data", "raw numbers colors editor"],
  ["output-speed", "Output Speed", "(w)indow", "no-data", "raw numbers colors editor"],
  ["total-speed", "Total Speed", "(w)indow", "no-data", "raw numbers colors editor"],
  ["five-hour-usage", "5h Usage", "(p)rogress toggle (u) show remaining", "no-data", "raw numbers colors"],
  ["five-hour-reset-timer", "5h Reset Timer", "(p)rogress toggle (s)hort time (t)imestamp (o)nly hours", "no-data", "raw numbers colors editor"],
  ["weekly-usage", "Weekly Usage", "(p)rogress toggle (u) show remaining", "no-data", "raw numbers colors"],
  ["weekly-reset-timer", "Weekly Reset Timer", "(p)rogress toggle (s)hort time (t)imestamp (o)nly hours", "no-data", "raw numbers colors editor"],
  ["session-clock", "Session Clock", "", "zero", "raw colors"],
  ["session-name", "Session Name", "", "", "raw colors"],
  ["claude-session-id", "Codex Session ID", "", "", "raw colors"],
  ["codex-session-id", "Codex Session ID", "", "", "raw colors"],
  ["version", "Version", "", "", "raw colors"],
  ["current-working-dir", "Current Working Dir", "(h)ome ~ (s)egments (f)ish style (l)ink mode (g)lyph", "", "raw colors editor"],
  ["sandbox-status", "Sandbox Status", "(f)ormat (n)erd font", "", "raw colors"],
  ["terminal-width", "Terminal Width", "", "", "raw colors"],
  ["free-memory", "Memory Usage", "", "", "raw numbers colors"],
  ["custom-text", "Custom Text", "(e)dit text", "merge-target-hidden", "colors editor"],
  ["custom-symbol", "Custom Symbol", "(e)dit symbol", "merge-target-hidden", "colors editor"],
  ["custom-command", "Custom Command", "(e)dit cmd (w)idth re(f)resh (p)reserve colors", "", "colors editor"],
] as const;

test("every widget is there, with its keys and options", () => {
  const offered = WIDGET_MANIFEST.map(({ type }) => {
    const widget = getWidget(type);
    const item = { id: "x", type };
    return [
      type,
      widget.getDisplayName(),
      (widget.getCustomKeybinds?.(item) ?? []).map(({ label }) => label).join(" "),
      (widget.getHideableStates?.() ?? []).map(({ key }) => key).join(" "),
      [
        widget.supportsRawValue() && "raw",
        widget.supportsNumberFormat?.() && "numbers",
        widget.supportsColors(item) && "colors",
        widget.renderEditor && "editor",
      ].filter(Boolean).join(" "),
    ];
  });
  expect(offered).toEqual(WIDGETS.map((row) => [...row]));
});

test("the editor's menus are there", () => {
  const labels = (items: readonly (string | { label?: string })[]) => items.flatMap((item) => (typeof item === "string" ? [] : [item.label]));
  expect(labels(buildMainMenuItems())).toEqual([
    "Lines", "Colors", "Powerline", "Global Overrides", "Terminal Width", "Export", "Import", "Save & Exit", "Exit Without Saving",
  ]);
  expect(labels(buildPowerlineSetupMenuItems(DEFAULT_SETTINGS.powerline))).toEqual(["Separator", "Start Cap", "End Cap", "Themes"]);
  expect(TERMINAL_WIDTH_OPTIONS).toEqual(["full", "full-minus-40", "full-until-compact"]);
  expect([...NUMBER_STYLES]).toEqual(["precise", "compact", "whole"]);
  expect(getPowerlineThemes()).toEqual([
    "custom", "nord", "nord-aurora", "monokai", "solarized", "minimal", "dracula", "catppuccin", "gruvbox", "onedark", "tokyonight",
  ]);
});

test("every setting is there", () => {
  expect(Object.keys(SettingsSchema.shape)).toEqual([
    "version", "lines", "flexMode", "compactThreshold", "colorLevel", "defaultSeparator", "defaultPadding", "defaultPaddingSide",
    "inheritSeparatorColors", "overrideBackgroundColor", "overrideForegroundColor", "globalBold", "terminalWidthCacheTtlSeconds",
    "minimalistMode", "numberFormat", "powerline",
  ]);
  expect(Object.keys(WidgetItemSchema.shape)).toEqual([
    "id", "type", "color", "backgroundColor", "bold", "dim", "character", "rawValue", "customText", "customSymbol", "commandPath",
    "preserveColors", "timeout", "refreshMs", "maxWidth", "merge", "excludeFromAutoAlign", "metadata", "numberFormat",
  ]);
  expect(Object.keys(PowerlineConfigSchema.shape)).toEqual([
    "enabled", "separators", "separatorInvertBackground", "startCaps", "endCaps", "theme", "autoAlign", "continueThemeAcrossLines",
  ]);
});

function run(command: string) {
  const { root } = tmpEnv();
  return spawnSync(process.execPath, [join(import.meta.dir, "../src/cli.ts"), command], {
    env: { PATH: process.env.PATH, HOME: root }, encoding: "utf8", input: "",
  });
}

test("every command is there", () => {
  const usage = run("--help").stderr;
  expect([...usage.matchAll(/^  (\(no command\)|\S+)/gm)].map(([, name]) => name)).toEqual([
    "(no command)", "render", "install", "import", "import", "update", "doctor", "revert", "--version",
  ]);
  expect(usage).toContain("[-y|--yes]");
  expect(usage).toContain("[--check]");
  expect(run("no-such-command").stderr).toBe(usage);
});

// The usage leaves out what only Codex and the footer itself start.
test("provider exits cleanly on EOF", () => {
  expect(run("provider")).toMatchObject({ status: 0, stderr: "" });
});

test("hook exits quietly on EOF", () => {
  // The hook exits with 0 even when it fails, and then says so on stdout.
  expect(run("hook")).toMatchObject({ status: 0, stderr: "", stdout: "" });
});
