import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpEnv } from "./helpers";
import { createTui } from "./tui-harness";
import { DEFAULT_SETTINGS } from "../src/types/Settings";
import { App } from "../src/tui/App";
import { VERSION } from "../src/version-info";

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise; });
  return { promise, resolve };
}

describe("configuration TUI", () => {
  test("bare editor adds a manifest widget, respects patched backspace, and previews through the production renderer", async () => {
    const { root } = tmpEnv();
    const settingsPath = join(root, "settings.json");
    const app = createTui(
      <App initialSettings={{ ...DEFAULT_SETTINGS, lines: [[]] }} settingsPath={settingsPath} />,
    );

    try {
      await app.shows(`cxstatusline Configuration | v${VERSION}`);
      await app.shows("Main Menu");
      await app.shows("codex");

      await app.write("\r");
      await app.shows("Edit Lines");

      await app.write("\r");
      await app.shows("Edit Line 1");

      await app.write("a");
      await app.write("mo");
      await app.shows("Search: mo");

      await app.write("\x7f");
      await app.shows("Search: m");

      await app.write("\r");
      await app.shows("Model");
    } finally {
      app.cleanup();
    }
  });

  test("line editor refuses a fourth configured row", async () => {
    const { root } = tmpEnv();
    const settingsPath = join(root, "settings.json");
    const app = createTui(
      <App initialSettings={{ ...DEFAULT_SETTINGS, lines: [[], [], []] }} settingsPath={settingsPath} />,
    );

    try {
      await app.write("\r");
      await app.write("a");
      await app.shows("Maximum of 3 lines");
    } finally {
      app.cleanup();
    }
  });

  test("editors never mutate the caller's settings and Escape only navigates", async () => {
    const { root } = tmpEnv();
    const settingsPath = join(root, "settings.json");
    const initialSettings = { ...DEFAULT_SETTINGS, lines: [[]] };
    const app = createTui(
      <App initialSettings={initialSettings} settingsPath={settingsPath} />,
    );

    try {
      await app.write("\r");
      await app.write("a");
      await app.shows("Line 2");
      expect(initialSettings.lines).toEqual([[]]);

      await app.write("\x1b");
      await app.shows("Main Menu");

      await app.write("\r");
      await app.shows("Line 2");
    } finally {
      app.cleanup();
    }
  });

  test("the terminal width menu saves the mode and the threshold", async () => {
    const { root } = tmpEnv();
    const settingsPath = join(root, "settings.json");
    const app = createTui(<App initialSettings={DEFAULT_SETTINGS} settingsPath={settingsPath} />);

    try {
      for (let index = 0; index < 4; index++) await app.write("\x1b[B");
      await app.write("\r");
      await app.shows("Full width always");
      await app.write("\x1b[B");
      await app.write("\r");
      await app.shows("Full width minus 40 (active)");
      await app.write("\x1b[B");
      await app.write("\r");
      await app.shows("Enter compact threshold");
      await app.write("\x1b");
      await app.shows("Full width minus 40 (active)");
      await app.write("\x1b[B");
      await app.write("\r");
      await app.shows("Enter compact threshold");
      await app.write("5x");
      await app.write("\x7f");
      await app.write("\x7f");
      await app.write("75");
      await app.write("\r");
      await app.shows("(threshold 75%, active)");
      await app.write("\x1b");
      await app.shows("Main Menu");
      await app.write("\x13");
      await app.shows("Configuration saved.");
      const saved = JSON.parse(readFileSync(settingsPath, "utf8"));
      expect(saved).toEqual({ ...JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), flexMode: "full-until-compact", compactThreshold: 75 });
    } finally {
      app.cleanup();
    }
  });

  test("invalid existing settings require confirmation before replacement", async () => {
    const { root } = tmpEnv();
    const settingsPath = join(root, "settings.json");
    writeFileSync(settingsPath, "{");
    const app = createTui(<App settingsPath={settingsPath} />);

    try {
      await app.shows("could not be parsed");
      expect(readFileSync(settingsPath, "utf8")).toBe("{");

      await app.write("\x1b");
      expect(readFileSync(settingsPath, "utf8")).toBe("{");
    } finally {
      app.cleanup();
    }
  });

  test("cancelling a pending import ignores its later completion", async () => {
    const { root } = tmpEnv();
    const settingsPath = join(root, "settings.json");
    const pendingImport = deferred<string>();
    const importRequests: string[] = [];
    const app = createTui(
      <App
        initialSettings={{ ...DEFAULT_SETTINGS, lines: [[]] }}
        settingsPath={settingsPath}
        readImportFile={(file) => {
          importRequests.push(file);
          return pendingImport.promise;
        }}
      />,
    );

    try {
      for (let index = 0; index < 6; index++) await app.write("\x1b[B");
      await app.write("\r");
      await app.shows("Enter the file path to import configuration from:");

      await app.write("/pending-import.json");
      await app.write("\r");
      expect(importRequests).toEqual(["/pending-import.json"]);

      await app.write("\x1b");
      await app.shows("Main Menu");
      await app.shows("codex");

      pendingImport.resolve(JSON.stringify({
        ...DEFAULT_SETTINGS,
        lines: [[{ id: "terminal-width", type: "terminal-width" }]],
      }));
      await app.write("");

      await app.shows("Main Menu");
      await app.shows("codex");
      expect(app.lastFrame()).not.toContain("Term: 120");
    } finally {
      app.cleanup();
    }
  });

  test("saving while an import is pending ignores its later completion", async () => {
    const { root } = tmpEnv();
    const settingsPath = join(root, "settings.json");
    const pendingImport = deferred<string>();
    const app = createTui(
      <App
        initialSettings={{ ...DEFAULT_SETTINGS, lines: [[]] }}
        settingsPath={settingsPath}
        readImportFile={() => pendingImport.promise}
      />,
    );

    try {
      for (let index = 0; index < 6; index++) await app.write("\x1b[B");
      await app.write("\r");
      await app.write("/pending-import.json");
      await app.write("\r");

      await app.write("\x13");
      await app.shows("Configuration saved.");

      pendingImport.resolve(JSON.stringify({
        ...DEFAULT_SETTINGS,
        lines: [[{ id: "terminal-width", type: "terminal-width" }]],
      }));
      await app.write("");

      await app.shows("Main Menu");
      expect(app.lastFrame()).not.toContain("Term: 120");
    } finally {
      app.cleanup();
    }
  });
});
