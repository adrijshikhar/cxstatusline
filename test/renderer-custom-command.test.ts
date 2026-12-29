import { expect, test } from "bun:test";
import { DEFAULT_SETTINGS, type Settings } from "../src/types/Settings";
import type { RenderContext } from "../src/types/RenderContext";
import { getVisibleText } from "../src/utils/ansi";
import { getColorAnsiCode } from "../src/utils/colors";
import { renderStatusLines } from "../src/utils/renderer";

// Command time is charged to the context, so each render needs its own budget.
const live = (): RenderContext => ({ data: { payload_version: 1 }, now: new Date(0), terminalWidth: 80, isPreview: false });
const command = "printf '\\033[31mred\\033[0m\\007 tail\\nsecond line\\n'";
const settings: Settings = {
  ...DEFAULT_SETTINGS,
  colorLevel: 3,
  lines: [[{ id: "c", type: "custom-command", commandPath: command, preserveColors: true, color: "cyan" }]],
};

test.skipIf(process.platform === "win32")("preserveColors keeps command SGR, drops other control chars and later lines", () => {
  const [row] = renderStatusLines(settings, live());
  expect(row).toContain("\x1b[31mred\x1b[0m tail");
  expect(row).not.toContain("\x07");
  expect(row).not.toContain("second");
  expect(getVisibleText(row!)).toBe("red tail");
  // Nor do its colours outlive the user's choice of none
  expect(renderStatusLines({ ...settings, colorLevel: 0 }, live())).toEqual(["red tail"]);
});

test.skipIf(process.platform === "win32")("overrideForegroundColor wins over preserveColors (gradient and solid)", () => {
  const cmd = "printf '\\033[32mgreen\\033[0m'";
  for (const overrideForegroundColor of ["gradient:hex:FF0000,hex:0000FF", "cyan"]) {
    const [row] = renderStatusLines({
      ...DEFAULT_SETTINGS,
      colorLevel: 3,
      overrideForegroundColor,
      lines: [[{ id: "c", type: "custom-command", commandPath: cmd, preserveColors: true }]],
    }, live());
    expect(row).not.toContain("\x1b[32m");
    expect(getVisibleText(row!)).toBe("green");
  }
});

test.skipIf(process.platform === "win32")("plain diagnostic tokens from preserveColors widgets take item colour", () => {
  const redCode = getColorAnsiCode("red", "truecolor", false);
  const failSettings: Settings = {
    ...DEFAULT_SETTINGS,
    colorLevel: 3,
    lines: [[{ id: "c", type: "custom-command", commandPath: "exit 3", preserveColors: true, color: "red" }]],
  };
  const [row] = renderStatusLines(failSettings, live());
  expect(row).toContain(redCode);
  expect(getVisibleText(row!)).toBe("[Exit: 3]");
});

test.skipIf(process.platform === "win32")("styled widgets apply background in non-Powerline mode and reapply across resets", () => {
  const bgCode = getColorAnsiCode("bgRed", "truecolor", true);
  const bgSettings: Settings = {
    ...DEFAULT_SETTINGS,
    colorLevel: 3,
    lines: [[{ id: "c", type: "custom-command", commandPath: "printf '\\033[31mred\\033[0m tail'", preserveColors: true, backgroundColor: "bgRed" }]],
  };
  const [row] = renderStatusLines(bgSettings, live());
  expect(row).toContain(bgCode + "\x1b[31mred");
  expect(row).toContain("\x1b[0m" + bgCode + " tail");
});
