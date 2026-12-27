import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_SETTINGS, type Settings } from "../src/types/Settings";
import type { WidgetItem } from "../src/types/Widget";
import { App } from "../src/tui/App";
import { tmpEnv } from "./helpers";
import { createTui } from "./tui-harness";

/** Edit the widget, press Escape `escapes` times, save, and return what reached disk. */
async function editThenBackOut(key: string, escapes: number): Promise<WidgetItem> {
  const { root } = tmpEnv();
  const settingsPath = join(root, "settings.json");
  const initialSettings: Settings = {
    ...DEFAULT_SETTINGS,
    lines: [[{ id: "cwd", type: "current-working-dir" }], [], []],
  };
  const app = createTui(<App initialSettings={initialSettings} settingsPath={settingsPath} />, { columns: 200 });

  try {
    await app.write("\r");
    await app.write("\r");
    await app.shows("Edit Line 1");

    await app.write(key);
    for (let index = 0; index < escapes; index++) await app.write("\x1b");

    await app.write("\x13");
    await new Promise<void>((resolve) => setTimeout(resolve, 200));

    const saved = JSON.parse(readFileSync(settingsPath, "utf8")) as Settings;
    return saved.lines[0]![0]!;
  } finally {
    app.cleanup();
  }
}

describe("widget edits survive navigating back", () => {
  test("a widget-editor toggle is kept from every screen it can be saved on", async () => {
    for (const escapes of [0, 1, 2]) {
      const widget = await editThenBackOut("f", escapes);
      expect(widget.metadata?.fishStyle, `fish style after ${escapes} Escape presses`).toBe("true");
    }
  });

  test("a reserved-key toggle is kept the same way", async () => {
    expect((await editThenBackOut("r", 2)).rawValue).toBe(true);
  });
});
