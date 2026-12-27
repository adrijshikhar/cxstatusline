import { describe, expect, test } from "bun:test";
import { DEFAULT_SETTINGS } from "../src/types/Settings";
import type { WidgetItem } from "../src/types/Widget";
import { ItemsEditor } from "../src/tui/components/ItemsEditor";
import { App } from "../src/tui/App";
import { tmpEnv } from "./helpers";
import { createTui } from "./tui-harness";
import { join } from "node:path";

describe("ItemsEditor windowing and live preview", () => {
  test("windows widget list and displays ↓ N more marker", async () => {
    let preview: WidgetItem[] | null = null;
    const onPreviewChange = (p: WidgetItem[] | null) => { preview = p; };
    const tui = createTui(
      <ItemsEditor
        widgets={[{ id: "1", type: "model" }]}
        onUpdate={() => {}}
        onPreviewChange={onPreviewChange}
        onBack={() => {}}
        lineNumber={1}
        settings={DEFAULT_SETTINGS}
      />
    );

    try {
      await tui.write("a");
      await tui.shows("ADD WIDGET");
      // Open the 'All' category
      await tui.write("\r");
      expect(tui.lastFrame()).toMatch(/↓ \d+ more/);
      expect(preview).not.toBeNull();
    } finally {
      tui.cleanup();
    }
  });

  test("App reflects live preview in status line while browsing picker", async () => {
    const { root } = tmpEnv();
    const settingsPath = join(root, "settings.json");
    const app = createTui(
      <App
        initialSettings={{ ...DEFAULT_SETTINGS, lines: [[]] }}
        settingsPath={settingsPath}
      />
    );

    try {
      // Enter Lines menu
      await app.write("\r");
      // Enter Edit Line 1
      await app.write("\r");
      await app.shows("Edit Line 1");

      // Press 'a' to open Add Widget picker
      await app.write("a");
      // Type search for "git-branch"
      await app.write("git-branch");
      await app.shows("Search: git-branch");

      // While highlighted in picker, status line preview should reflect git branch widget
      await app.shows("⎇ main");

      // Escape cancels the search and picker, restoring empty line
      await app.write("\x1b"); // Clears search query
      await app.write("\x1b"); // Closes picker
      expect(app.lastFrame()).not.toContain("⎇ main");
    } finally {
      app.cleanup();
    }
  });
});
