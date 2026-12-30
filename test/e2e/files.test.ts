/** What the editor does with files: export, import, saving, leaving, and settings it cannot read. */
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import defaults from "../../src/default-settings.json" with { type: "json" };
import { type Home, settingsFile, withEditor, withHome } from "./programs";
import { BACKSPACE, bar, BASE, check, CTRL_C, CTRL_S, DOWN, edit, ENTER, ESC, expectFooter, open, press, readSettings, type Step, text, UP, usePrograms, widget, writeSettings } from "./scenarios";

usePrograms();

const greek = { lines: [[text("alpha"), bar(), text("beta")], [text("gamma")]] };
const EXPORT = open("Export", "Enter the file path to export your configuration to:");
const IMPORT = open("Import", "Enter the file path to import configuration from:");
const BOLD: readonly Step[] = [...open("Global Overrides", "Configure rendering-wide padding"), ["o", "Global Bold: Enabled"], [ESC, "Main Menu (unsaved changes)"]];
const raw = (home: Home): string => readFileSync(settingsFile(home), "utf8");

test.concurrent("Export writes the settings, and Import reads that file back after a preview", () =>
  edit({ ...greek, colorLevel: 3, defaultPadding: "." }, async (editor, home) => {
    const file = `${settingsFile(home)}.export.json`;
    const before = raw(home);
    await press(editor, [...EXPORT, [ENTER, `Exported to ${file}`]]);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ ...BASE, ...greek, colorLevel: 3, defaultPadding: "." });
    expect(raw(home)).toBe(before);

    await press(editor, [
      [ENTER, "Edit Lines"],
      ["d", "Delete Line 1?"],
      [ENTER, "Edit Lines"],
      [ESC, "Main Menu (unsaved changes)"],
      [CTRL_S, "Configuration saved."],
    ]);
    expect(readSettings(home).lines).toEqual([greek.lines[1]]);
    await expectFooter(home, { footer: [".gamma."] });

    await press(editor, [
      ...IMPORT,
      [file, `Path: ${file}`],
      [ENTER, "Import Preview"],
    ]);
    expect(editor.screen()).toContain(".alpha. | .beta.\n.gamma.\nApply this preset?");
    expect(readSettings(home).lines).toEqual([greek.lines[1]]);
    await press(editor, [[ENTER, "Imported configuration."]]);
    expect(readSettings(home)).toEqual({ ...BASE, ...greek, colorLevel: 3, defaultPadding: "." });
    await expectFooter(home, { footer: [".alpha. | .beta.", ".gamma."] });
  }));

test.concurrent("Export goes to a path of one's own, says when it cannot, and Escape writes nothing", () =>
  edit(greek, async (editor, home) => {
    const file = `${settingsFile(home)}.export.json`;
    await press(editor, [
      ...EXPORT,
      ["/none", ".export.json/none"],
      [ENTER, "Could not export settings."],
      ...["non", "no", "n", ""].map((rest): Step => [BACKSPACE, new RegExp(`\\.export\\.json/${rest} *$`, "m")]),
      [BACKSPACE, /\.export\.json *$/m],
      [BACKSPACE, /\.export\.jso *$/m],
      [ESC, "Main Menu"],
    ]);
    expect(existsSync(file)).toBe(false);
    expect(existsSync(file.slice(0, -1))).toBe(false);
    await press(editor, [...EXPORT, [BACKSPACE, /\.export\.jso *$/m], ["5", ".export.jso5"], [ENTER, `Exported to ${settingsFile(home)}.export.jso5`]]);
    expect(JSON.parse(readFileSync(`${settingsFile(home)}.export.jso5`, "utf8"))).toEqual({ ...BASE, ...greek });
  }));

test.concurrent("Import says what is wrong with a file, and changes nothing", () =>
  edit(greek, async (editor, home) => {
    const before = raw(home);
    writeFileSync(join(home.project, "broken.json"), "{ not json");
    writeFileSync(join(home.project, "other.json"), '{"lines":[]}');
    await press(editor, [
      ...IMPORT,
      [ENTER, "Enter a file path."],
      ["none.json", "Path: none.json"],
      [ENTER, "Could not read the selected file."],
      [ESC, "Main Menu"],
      ...IMPORT,
      ["broken.json", "Path: broken.json"],
      [ENTER, "The selected file could not be parsed. Choose a valid JSON file."],
      [ESC, "Main Menu"],
      ...IMPORT,
      ["other.jsonx", "Path: other.jsonx"],
      [BACKSPACE, /Path: other\.json *$/m],
      [ENTER, "The selected file is not a supported preset."],
      [CTRL_S, "Configuration saved."],
    ]);
    expect(JSON.parse(raw(home))).toEqual(JSON.parse(before));
  }));

test.concurrent("Import shows the commands a file would run and the widgets it drops, and No refuses it", () =>
  edit(greek, async (editor, home) => {
    const before = raw(home);
    const preset = {
      version: 3,
      lines: [[
        text("alpha"),
        { id: "1", type: "custom-command", commandPath: "echo \u001b[2Jone" },
        { id: "2", type: "custom-command", commandPath: "echo two", refreshMs: 5000 },
        { id: "3", type: "block-timer" },
      ]],
    };
    writeFileSync(join(home.project, "preset.json"), JSON.stringify(preset));
    await press(editor, [...IMPORT, ["preset.json", "Path: preset.json"], [ENTER, "Import Preview"]]);
    for (const line of [
      "Deferred unsupported widgets: block-timer",
      "Commands that will run on every render:\n  echo \\u001b[2Jone",
      "Cached commands (run in background):\n  echo two (every 5000ms)",
    ]) expect(editor.screen()).toContain(line);
    await press(editor, [[DOWN, "▶  No"], [ENTER, "Main Menu"], [CTRL_S, "Configuration saved."]]);
    expect(JSON.parse(raw(home))).toEqual(JSON.parse(before));
    await expectFooter(home, { footer: ["alpha | beta", "gamma"] });
  }));

test.concurrent("Save & Exit asks, saves and ends", () =>
  edit(greek, async (editor, home) => {
    const before = raw(home);
    const save = open("Save & Exit", "Save the current configuration and exit?");
    await press(editor, [...BOLD, ...save, [DOWN, "▶  No"], [ENTER, "Main Menu (unsaved changes)"], ...save]);
    expect(raw(home)).toBe(before);
    expect(await editor.exits(ENTER)).toBe(0);
    expect(readSettings(home)).toEqual({ ...BASE, ...greek, globalBold: true });
    await expectFooter(home, { styled: ["[#d7d7d7 bold]alpha[#5f5f5f bold] | [#d7d7d7 bold]beta", "[#d7d7d7 bold]gamma"] });
  }));

test.concurrent("Ctrl+S saves from any screen and stays, and Ctrl+C ends", () =>
  edit(greek, async (editor, home) => {
    await press(editor, [...open("Global Overrides", "Configure rendering-wide padding"), ["o", "Global Bold: Enabled"], [CTRL_S, "Configuration saved."]]);
    expect(editor.screen()).toMatch(/^Main Menu$/m);
    expect(readSettings(home)).toEqual({ ...BASE, ...greek, globalBold: true });
    await press(editor, [...open("Global Overrides", "Configure rendering-wide padding"), ["o", "Global Bold: Disabled"]]);
    expect(await editor.exits(CTRL_C)).toBe(0);
    expect(readSettings(home)).toEqual({ ...BASE, ...greek, globalBold: true });
  }));

test.concurrent("Exit Without Saving asks, names what would be lost, and leaves the file alone", () =>
  edit(greek, async (editor, home) => {
    const before = raw(home);
    await press(editor, [
      ...open("Exit Without Saving", "Exit without saving?"),
      [ESC, "Main Menu"],
      ...BOLD,
      ...open("Exit Without Saving", "Discard unsaved changes and exit?"),
      [DOWN, "▶  No"],
      [ENTER, "Main Menu (unsaved changes)"],
      ...open("Exit Without Saving", "Discard unsaved changes and exit?"),
    ]);
    expect(await editor.exits(ENTER)).toBe(0);
    expect(raw(home)).toBe(before);
    await expectFooter(home, { footer: ["alpha | beta", "gamma"] });
  }));

test.concurrent("Saving says when it cannot", () =>
  edit(greek, async (editor, home) => {
    await press(editor, BOLD);
    rmSync(settingsFile(home));
    mkdirSync(settingsFile(home));
    await press(editor, [
      [CTRL_S, "Could not save settings."],
      ...open("Save & Exit", "Save the current configuration and exit?"),
      [ENTER, "Main Menu (unsaved changes)"],
    ]);
  }));

const ASKS = "Existing settings could not be parsed and have not been changed.";
test.concurrent("Broken settings stay as they are when one says No", () =>
  withHome({}, async (home) => {
    writeSettings(home, "{ broken");
    await withEditor(home, { opensWith: ASKS }, async (editor) => {
      await press(editor, [[DOWN, "▶  No"]]);
      expect(await editor.exits(ENTER)).toBe(0);
    });
    await withEditor(home, { opensWith: ASKS }, async (editor) => { expect(await editor.exits(ESC)).toBe(0); });
    expect(raw(home)).toBe("{ broken");
  }));

test.concurrent("Broken settings are replaced by the defaults only when saved", () =>
  withHome({}, async (home) => {
    writeSettings(home, "{ broken");
    await withEditor(home, { opensWith: ASKS }, async (editor) => {
      await press(editor, [[ENTER, "Main Menu"], ...BOLD]);
      expect(raw(home)).toBe("{ broken");
      await press(editor, [[CTRL_S, "Configuration saved."]]);
    });
    expect(readSettings(home)).toEqual({ ...BASE, lines: defaults.lines, globalBold: true });
    await expectFooter(home, { footer: [/^Model: GPT-5\.6 Terra \| /, /^Thinking: high \| /, /^Mem: /] });
  }));

test.concurrent("The first start writes the defaults and opens on them", () =>
  withHome({}, async (home) => {
    await withEditor(home, {}, async (editor) => {
      expect(editor.screen()).toContain("Thinking: high | ");
      expect(readSettings(home)).toEqual({ ...BASE, lines: defaults.lines });
    });
  }));

check("The window", [
  {
    feature: "a small one shows a part of the list of widgets",
    start: { lines: [[text("alpha")]] },
    terminal: { columns: 80, rows: 24 },
    steps: [
      ...open("Lines", "Edit Lines"),
      [ENTER, "Edit Line 1"],
      ["a", "Search across all widget"],
      [ENTER, "↓ 32 more"],
      [UP, "▶  37. Custom Command"],
      [ENTER, "▶  Custom Command (No command)"],
    ],
    saved: { lines: [[text("alpha"), { id: "(new)", type: "custom-command" }]] },
    footer: ["alpha"],
  },
]);

test.concurrent("The preview follows the size of the window", () =>
  edit({ lines: [[widget("terminal-width")]] }, async (editor) => {
    expect(editor.screen()).toContain("Term: 200");
    editor.resize(90, 40);
    await editor.shows("Term: 90");
  }));

if (process.env.CXSTATUSLINE_TEST_NATIVE) {
  test.concurrent("Import replays the command list after widening and narrowing the terminal", () =>
    edit(greek, async (editor, home) => {
      const before = raw(home);
      const commands = [1, 2, 3].map(n => ({
        type: "custom-command", id: String(n), refreshMs: 5000, commandPath: `echo command-${n} ${"x".repeat(36)} tail-${n}`,
      }));
      writeFileSync(join(home.project, "review.json"), JSON.stringify({ lines: [commands] }));
      await press(editor, [...IMPORT, ["review.json", "Path: review.json"]]);
      editor.resize(38, 12);
      await editor.press(ENTER, "(1/7)");
      for (let i = 2; i <= 4; i++) await editor.press(ENTER, `(${i}/7)`);
      editor.resize(120, 12);
      await editor.shows("(1/4)");
      await editor.press(ENTER, "tail-1");
      expect(raw(home)).toBe(before);
      editor.resize(38, 12);
      await editor.shows("(1/7)");
      for (const n of [1, 2, 3]) {
        await editor.press(ENTER, `command-${n}`);
        await editor.press(ENTER, `tail-${n}`);
        expect(raw(home)).toBe(before);
      }
      await editor.shows("Apply this preset?");
      await editor.press(ENTER, "Imported configuration.");
      expect(readSettings(home).lines[0]).toEqual(commands);
    }));
}
