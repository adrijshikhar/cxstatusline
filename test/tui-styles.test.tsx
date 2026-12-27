import { expect, test } from "bun:test";
import { DEFAULT_SETTINGS, type Settings } from "../src/types/Settings";
import { App } from "../src/tui/App";
import { PowerlineSeparatorEditor } from "../src/tui/components/PowerlineSeparatorEditor";
import { applyCustomPowerlineTheme } from "../src/tui/components/PowerlineThemeSelector";
import { PREVIEW_CONTEXT } from "../src/tui/components/StatusLinePreview";
import { getVisibleText } from "../src/utils/ansi";
import { renderStatusLines } from "../src/utils/renderer";
import { tmpEnv } from "./helpers";
import { createTui } from "./tui-harness";

function styleSettings(): Settings {
  return {
    ...DEFAULT_SETTINGS,
    lines: [[
      { id: "model", type: "model" },
      { id: "current-working-dir", type: "current-working-dir" },
    ]],
  };
}

test("selecting a Powerline theme changes the production preview", async () => {
  const { root } = tmpEnv();
  const initialSettings = styleSettings();
  const app = createTui(<App initialSettings={initialSettings} settingsPath={`${root}/settings.json`} />, { flush: true });

  try {
    await app.write("\x1b[B");
    await app.write("\x1b[B");
    await app.write("\r");
    await app.shows("Powerline Setup");

    await app.write("t");
    for (let index = 0; index < 3; index++) await app.write("\x1b[B");
    await app.write("\r");
    await app.shows("Powerline Theme Selection");

    for (let index = 0; index < 4; index++) await app.write("\x1b[B");
    await app.write("\r");

    const expected = renderStatusLines({
      ...initialSettings,
      defaultPadding: " ",
      powerline: { ...initialSettings.powerline, enabled: true, theme: "dracula" },
    }, { ...PREVIEW_CONTEXT, isPreview: true, terminalWidth: 120 })[0];
    await app.shows("Dracula");
    expect(getVisibleText(app.lastFrame())).toContain(getVisibleText(expected ?? ""));
    await app.shows("\x1b[48;5;141m");
  } finally {
    app.cleanup();
  }
});

test("selecting a gradient changes the production preview", async () => {
  const { root } = tmpEnv();
  const initialSettings = styleSettings();
  const app = createTui(<App initialSettings={initialSettings} settingsPath={`${root}/settings.json`} />, { flush: true });

  try {
    for (let index = 0; index < 3; index++) await app.write("\x1b[B");
    await app.write("\r");
    await app.write("g");
    await app.shows("Select Gradient");

    await app.write("\r");
    const expected = renderStatusLines(
      { ...initialSettings, overrideForegroundColor: "gradient:atlas" },
      { ...PREVIEW_CONTEXT, isPreview: true, terminalWidth: 120 },
    )[0];
    expect(getVisibleText(app.lastFrame())).toContain(getVisibleText(expected ?? ""));
    await app.shows("\x1b[38;5;216m");
  } finally {
    app.cleanup();
  }
});

test("customizing a Powerline theme restarts its palette on every row", () => {
  const customized = applyCustomPowerlineTheme({
    ...styleSettings(),
    lines: [
      [{ id: "model", type: "model" }, { id: "current-working-dir", type: "current-working-dir" }],
      [{ id: "branch", type: "git-branch" }],
    ],
  }, "dracula");

  expect(customized?.powerline.theme).toBe("custom");
  expect(customized?.lines[0]?.[0]?.backgroundColor).toBe("ansi256:141");
  expect(customized?.lines[1]?.[0]?.backgroundColor).toBe("ansi256:141");
});

test("cycling a custom separator left uses the last preset and its inversion", async () => {
  const updates: Settings[] = [];
  const app = createTui(<PowerlineSeparatorEditor
    settings={{ ...styleSettings(), powerline: { ...DEFAULT_SETTINGS.powerline, separators: ["X"], separatorInvertBackground: [false] } }}
    mode="separator"
    onUpdate={(settings) => updates.push(settings)}
    onBack={() => undefined}
  />, { flush: true });

  try {
    await app.write("\x1b[D");
    expect(updates.at(-1)?.powerline.separators).toEqual(["\uE0B6"]);
    expect(updates.at(-1)?.powerline.separatorInvertBackground).toEqual([true]);
  } finally {
    app.cleanup();
  }
});
