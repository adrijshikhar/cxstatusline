import { expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_SETTINGS, type Settings } from "../src/types/Settings";
import { App } from "../src/tui/App";
import { escapeControlCharacters } from "../src/tui/components/ImportPreviewDialog";
import { exportPreset } from "../src/utils/presets";
import { tmpEnv } from "./helpers";
import { createTui, type TuiHarness } from "./tui-harness";

function initialSettings(): Settings {
  return { ...DEFAULT_SETTINGS, lines: [[{ id: "model", type: "model" }]] };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise; });
  return { promise, resolve };
}

async function openImport(app: TuiHarness, file: string): Promise<void> {
  for (let index = 0; index < 6; index++) await app.write("\x1b[B");
  await app.write("\r");
  await app.write(file);
  await app.write("\r");
}

test("cancelling an import preview leaves the settings file byte-identical", async () => {
  const { root } = tmpEnv();
  const settingsPath = join(root, "settings.json");
  const importPath = join(root, "import.json");
  const before = "{\"kept\":true}\n";
  writeFileSync(settingsPath, before);
  writeFileSync(importPath, exportPreset({ ...initialSettings(), lines: [[{ id: "term", type: "terminal-width" }]] }));
  const app = createTui(<App initialSettings={initialSettings()} settingsPath={settingsPath} />, { flush: true });

  try {
    await openImport(app, importPath);
    await app.shows("Import Preview");
    await app.shows("Term: 120");
    expect(readFileSync(settingsPath, "utf8")).toBe(before);

    await app.write("\x1b");
    await app.shows("Main Menu");
    expect(app.lastFrame()).not.toContain("Term: 120");
    expect(readFileSync(settingsPath, "utf8")).toBe(before);
  } finally {
    app.cleanup();
  }
});

test("confirming an import saves the preview atomically", async () => {
  const { root } = tmpEnv();
  const settingsPath = join(root, "settings.json");
  const importPath = join(root, "import.json");
  const imported: Settings = { ...initialSettings(), lines: [[{ id: "term", type: "terminal-width" }]] };
  writeFileSync(settingsPath, "old bytes");
  writeFileSync(importPath, exportPreset(imported));
  const app = createTui(<App initialSettings={initialSettings()} settingsPath={settingsPath} />, { flush: true });

  try {
    await openImport(app, importPath);
    await app.write("\r");
    await new Promise<void>((resolve) => setTimeout(resolve, 20));

    await app.shows("Imported");
    expect(JSON.parse(readFileSync(settingsPath, "utf8"))).toEqual(imported);
    expect(readdirSync(root).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  } finally {
    app.cleanup();
  }
});

test("import confirmation stays busy until its save completes", async () => {
  const { root } = tmpEnv();
  const settingsPath = join(root, "settings.json");
  const importPath = join(root, "import.json");
  const imported: Settings = { ...initialSettings(), lines: [[{ id: "term", type: "terminal-width" }]] };
  const pendingWrite = deferred<void>();
  let persisted = initialSettings();
  const writes: Settings[] = [];
  writeFileSync(importPath, exportPreset(imported));
  const app = createTui(<App
    initialSettings={initialSettings()}
    settingsPath={settingsPath}
    writeSettings={async (_file, settings) => {
      writes.push(settings);
      await pendingWrite.promise;
      persisted = settings;
    }}
  />, { flush: true });

  try {
    await openImport(app, importPath);
    await app.write("\r");
    await app.shows("Applying imported configuration");
    expect(writes).toEqual([imported]);

    await app.write("\x1b");
    await app.write("\x13");
    expect(writes).toEqual([imported]);

    pendingWrite.resolve();
    await app.write("");
    await app.shows("Imported configuration.");
    expect(persisted).toEqual(imported);
  } finally {
    pendingWrite.resolve();
    app.cleanup();
  }
});

test("import preview lists every custom command before asking to apply", async () => {
  const { root } = tmpEnv();
  const presetPath = join(root, "commands.json");
  writeFileSync(presetPath, exportPreset({
    ...DEFAULT_SETTINGS,
    lines: [[
      { id: "a", type: "custom-command", commandPath: "date +%H:%M" },
      { id: "s", type: "separator" },
      { id: "b", type: "custom-command", commandPath: "git status -s | wc -l", preserveColors: true },
    ]],
  }));
  const app = createTui(<App initialSettings={initialSettings()} settingsPath={join(root, "settings.json")} />, { flush: true });
  try {
    await openImport(app, presetPath);
    await app.shows("Commands that will run on every render:");
    await app.shows("date +%H:%M");
    await app.shows("git status -s | wc -l");
    await app.shows("Apply this preset?");
  } finally {
    app.cleanup();
  }
});

test("import preview lists cached commands separately with their interval", async () => {
  const { root } = tmpEnv();
  const presetPath = join(root, "cached-commands.json");
  writeFileSync(presetPath, exportPreset({
    ...DEFAULT_SETTINGS,
    lines: [[
      { id: "a", type: "custom-command", commandPath: "sync-cmd" },
      { id: "b", type: "custom-command", commandPath: "cached-cmd", refreshMs: 5000 },
    ]],
  }));
  const app = createTui(<App initialSettings={initialSettings()} settingsPath={join(root, "settings.json")} />, { flush: true });
  try {
    await openImport(app, presetPath);
    await app.shows("Commands that will run on every render:\n  sync-cmd");
    await app.shows("Cached commands (run in background):\n  cached-cmd (every 5000ms)");
  } finally {
    app.cleanup();
  }
});

test("shows control characters as text instead of sending them to the terminal", () => {
  expect(escapeControlCharacters("a\u001b]52;c;AAAA\u0007b\u009b")).toBe("a\\u001b]52;c;AAAA\\u0007b\\u009b");
  expect(escapeControlCharacters("plain ✓")).toBe("plain ✓");
});
