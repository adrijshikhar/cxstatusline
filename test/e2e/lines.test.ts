/** Edit Lines: the rows, and the widgets in one of them. */
import { test } from "bun:test";
import { BACKSPACE, bar, check, complaints, DOWN, edit, ENTER, ESC, expectKnownBug, LEFT, NEW, open, press, RIGHT, ROW, text, TOO_DEEP, typing, UP, usePrograms, widget } from "./scenarios";

usePrograms();

const LINES = open("Lines", "Edit Lines");
const three = [[text("alpha")], [text("beta")], [text("gamma")]];
const greek = [[text("alpha"), text("beta"), text("gamma")]];

check("Edit Lines", [
  {
    feature: "a adds a row",
    start: { lines: [[text("alpha")]] },
    steps: [
      ...LINES,
      ["a", "Line 2 (empty)"],
      [ESC, "Main Menu (unsaved changes)"],
      [ENTER, "Edit Lines"],
      [DOWN, "▶  Line 2 (empty)"],
      [ENTER, "Edit Line 2"],
      ["a", "[ADD WIDGET]"],
      ...typing("Search: ", "custom text"),
      [ENTER, "▶  Custom Text (Empty)"],
      ["e", "Enter custom text:"],
      ...typing("Enter custom text: ", "beta"),
      [ENTER, "▶  Custom Text (beta)"],
    ],
    saved: { lines: [[text("alpha")], [{ id: NEW, type: "custom-text", customText: "beta" }]] },
    footer: ["alpha", "beta"],
    complains: true,
  },
  {
    feature: "a refuses a fourth row",
    start: { lines: three },
    steps: [...LINES, ["a", "Maximum of 3 lines"]],
    saved: {},
    footer: ["alpha", "beta", "gamma"],
  },
  {
    feature: "d deletes a row after asking",
    start: { lines: three },
    steps: [
      ...LINES,
      [DOWN, "▶  Line 2"],
      ["d", "Delete Line 2?"],
      [DOWN, "▶  No"],
      [ENTER, "Edit Lines"],
      ["d", "Delete Line 2?"],
      [ENTER, "Edit Lines"],
    ],
    saved: { lines: [three[0], three[2]] },
    footer: ["alpha", "gamma"],
  },
  {
    feature: "m moves a row",
    start: { lines: [three[0], three[1], []] },
    steps: [
      ...LINES,
      ["m", "[MOVE MODE]"],
      [DOWN, "◆  Line 2 (1 widget)"],
      [DOWN, "◆  Line 3 (1 widget)"],
      [ENTER, "Enter to edit; (a)dd, (d)elete, (m)ove"],
    ],
    saved: { lines: [three[1], [], three[0]] },
    footer: ["beta", "alpha"],
  },
  {
    feature: "Back leaves the rows",
    start: { lines: three },
    steps: [...LINES, [UP, "▶  ← Back"], [ENTER, "Main Menu"]],
    saved: {},
    footer: ["alpha", "beta", "gamma"],
  },
]);

test.concurrent("Known bug: a selects the row it added, and then the selection jumps between the rows for ever", () =>
  edit({ lines: [[text("alpha")]] }, async (editor) => {
    await press(editor, [...LINES, ["a", "▶  Line 2 (empty)"]]);
    const selected = new Set<string>();
    for (const end = Date.now() + 5_000; Date.now() < end && !(selected.size > 1 && complaints(editor).length > 0); await Bun.sleep(5)) {
      selected.add(/▶ {2}(.*)/.exec(editor.screen())?.[1] ?? "nothing");
    }
    expectKnownBug({ selected: [...selected].sort(), complaints: complaints(editor) }, {
      now: { selected: ["Line 1 (1 widget)", "Line 2 (empty)"], complaints: [TOO_DEEP] },
      wanted: { selected: ["Line 2 (empty)"], complaints: [] },
    });
  }));

// A key held down over a slow connection arrives like this.
test.concurrent("Known bug: of keys that arrive together only one counts", () =>
  edit({ lines: greek }, async (editor) => {
    await press(editor, [...ROW, [DOWN + DOWN, /▶ {2}Custom Text \((beta|gamma)\)/]]);
    for (const end = Date.now() + 1_000; !editor.screen().includes("▶  Custom Text (gamma)") && Date.now() < end;) await Bun.sleep(10);
    expectKnownBug(/▶ {2}(.*)/.exec(editor.screen())?.[1], { now: "Custom Text (beta)", wanted: "Custom Text (gamma)" });
  }));

check("Edit Line", [
  {
    feature: "a adds a widget after the selected one, found by the search",
    start: { lines: greek },
    steps: [
      ...ROW,
      ["a", "[ADD WIDGET]"],
      ...typing("Search: ", "modx"),
      [BACKSPACE, /Search: mod$/m],
      [ENTER, "▶  Model"],
    ],
    saved: { lines: [[text("alpha"), { id: NEW, type: "model" }, text("beta"), text("gamma")]] },
    footer: ["alphaModel: GPT-5.6 Terrabetagamma"],
  },
  {
    feature: "a adds a widget found through its category",
    start: { lines: greek },
    steps: [
      ...ROW,
      ["a", "Search across all widget categories."],
      [DOWN, "▶  2. Layout"],
      [DOWN, "▶  3. Core"],
      [ENTER, "▶  1. Model"],
      // The preview has it before Enter does.
      [DOWN, "alphaThinking: highbetagamma"],
      [ENTER, "▶  Thinking Effort"],
    ],
    saved: { lines: [[text("alpha"), { id: NEW, type: "thinking-effort" }, text("beta"), text("gamma")]] },
    footer: ["alphaThinking: highbetagamma"],
  },
  {
    feature: "the search in a category, and Escape clears a search before it goes back",
    start: { lines: greek },
    steps: [
      ...ROW,
      ["a", "Search across all widget categories."],
      ...typing("Search: ", "zz"),
      [ESC, "▶  1. All"],
      [ENTER, "Enter to add"],
      ...typing("Search: ", "vers"),
      [ESC, "2. Flex Separator"],
      [ESC, "Enter to choose"],
      [ESC, "Edit Line 1"],
    ],
    saved: {},
    footer: ["alphabetagamma"],
  },
  {
    feature: "i inserts a widget before the selected one",
    start: { lines: greek },
    steps: [...ROW, [DOWN, "▶  Custom Text (beta)"], ["i", "[INSERT WIDGET]"], ...typing("Search: ", "version"), [ENTER, "▶  Version"]],
    saved: { lines: [[text("alpha"), { id: NEW, type: "version" }, text("beta"), text("gamma")]] },
    footer: ["alphav0.180.0betagamma"],
  },
  {
    feature: "d deletes the selected widget",
    start: { lines: greek },
    steps: [...ROW, [DOWN, "▶  Custom Text (beta)"], ["d", "▶  Custom Text (gamma)"]],
    saved: { lines: [[text("alpha"), text("gamma")]] },
    footer: ["alphagamma"],
  },
  {
    feature: "k duplicates the selected widget",
    start: { lines: [[text("alpha"), text("beta", { color: "red", metadata: { hide: "merge-target-hidden" } }), text("gamma")]] },
    steps: [...ROW, [DOWN, "▶  Custom Text (beta)"], ["k", "alphabetabetagamma"]],
    saved: {
      lines: [[
        text("alpha"),
        text("beta", { color: "red", metadata: { hide: "merge-target-hidden" } }),
        text("beta", { id: NEW, color: "red", metadata: { hide: "merge-target-hidden" } }),
        text("gamma"),
      ]],
    },
    styled: ["[#d7d7d7]alpha[#d70000]betabeta[#d7d7d7]gamma"],
  },
  {
    feature: "c clears the row after asking",
    start: { lines: [greek[0], [text("delta")]] },
    steps: [
      ...ROW,
      ["c", "Clear every widget from Line 1?"],
      [ESC, "Edit Line 1"],
      ["c", "Clear every widget from Line 1?"],
      [ENTER, "No widgets yet. Press (a) to add one."],
    ],
    saved: { lines: [[], [text("delta")]] },
    footer: ["delta"],
  },
  {
    feature: "Enter moves a widget",
    start: { lines: greek },
    steps: [
      ...ROW,
      [ENTER, "[MOVE MODE]"],
      [DOWN, "betaalphagamma"],
      [DOWN, "betagammaalpha"],
      [ENTER, "(a)dd, (i)nsert"],
      [UP, "▶  Custom Text (gamma)"],
    ],
    saved: { lines: [[text("beta"), text("gamma"), text("alpha")]] },
    footer: ["betagammaalpha"],
  },
  {
    feature: "← and → change the type and keep the rest",
    start: { lines: [[text("alpha", { color: "red" }), widget("model")]] },
    steps: [
      ...ROW,
      [RIGHT, "[CHANGE WIDGET]"],
      ...typing("Search: ", "version"),
      [ENTER, "▶  Version"],
      [DOWN, "▶  Model"],
      [LEFT, "[CHANGE WIDGET]"],
      ...typing("Search: ", "session"),
      [DOWN, "▶  2. Session Name"],
      [UP, "▶  1. Session Clock"],
      [DOWN, "▶  2. Session Name"],
      [ENTER, "▶  Session Name"],
    ],
    saved: { lines: [[{ id: "alpha", type: "version", customText: "alpha", color: "red" }, { id: "model", type: "session-name" }]] },
    styled: ["[#d70000]v0.180.0[#008787]Session: hello there"],
  },
  {
    feature: "Space changes the character of a separator",
    start: { lines: [[text("alpha"), bar(), text("beta"), { ...bar(), id: "second" }, text("gamma")]] },
    steps: [
      ...ROW,
      [DOWN, "▶  Separator (|)"],
      [" ", "Separator (-)"],
      [" ", "Separator (,)"],
      [" ", "Separator ( )"],
      [" ", "alpha | beta | gamma"],
      [" ", "Separator (-)"],
      [DOWN, "▶  Custom Text (beta)"],
      [DOWN, "▶  Separator (|)"],
      [" ", "▶  Separator (-)"],
      [" ", "▶  Separator (,)"],
    ],
    saved: { lines: [[text("alpha"), bar({ character: "-" }), text("beta"), bar({ id: "second", character: "," }), text("gamma")]] },
    footer: ["alpha - beta, gamma"],
  },
  {
    feature: "a adds a separator and a flex separator",
    start: { lines: [[text("alpha"), text("beta"), text("gamma")]] },
    steps: [
      ...ROW,
      ["a", "[ADD WIDGET]"],
      ...typing("Search: ", "separator"),
      [ENTER, "▶  Separator (|)"],
      [DOWN, "▶  Custom Text (beta)"],
      ["a", "[ADD WIDGET]"],
      ...typing("Search: ", "flex"),
      [ENTER, "▶  Flex Separator"],
    ],
    saved: { lines: [[text("alpha"), { id: NEW, type: "separator" }, text("beta"), { id: NEW, type: "flex-separator" }, text("gamma")]] },
    footer: ["alpha | beta<->gamma"],
  },
  {
    feature: "r shows the bare value",
    start: { lines: [[widget("thinking-effort"), bar(), widget("version")]] },
    steps: [...ROW, ["r", /^high \| /m], ["r", "Thinking: high | "], ["r", /^high \| /m]],
    saved: { lines: [[widget("thinking-effort", { rawValue: true }), bar(), widget("version")]] },
    footer: ["high | v0.180.0"],
  },
  {
    feature: "m merges with the next widget, then without its padding, then not at all",
    start: { lines: greek, defaultSeparator: "|", defaultPadding: "." },
    steps: [
      ...ROW,
      ["m", ".alpha..beta. | .gamma."],
      [DOWN, "▶  Custom Text (beta)"],
      ["m", ".alpha..beta..gamma."],
      ["m", ".alpha..betagamma."],
      ["m", ".alpha..beta. | .gamma."],
      ["m", ".alpha..beta..gamma."],
      ["m", ".alpha..betagamma."],
    ],
    saved: { lines: [[text("alpha", { merge: true }), text("beta", { merge: "no-padding" }), text("gamma")]] },
    footer: [".alpha..betagamma."],
  },
  {
    feature: "m on the last widget takes away a merge from before",
    // Nothing on the screen changes with it, so the wait is for the key after it.
    start: { lines: [[text("alpha"), text("beta", { merge: true })]] },
    steps: [...ROW, [DOWN, "▶  Custom Text (beta)"], ["m" + DOWN, "▶  Custom Text (alpha)"]],
    saved: { lines: [[text("alpha"), text("beta")]] },
    footer: ["alphabeta"],
  },
  {
    feature: "x keeps a widget and those after it out of the alignment",
    start: {
      lines: [[text("a"), text("b"), text("c")], [text("alpha"), text("beta"), text("gamma")]],
      powerline: { enabled: true, separators: ["|"], separatorInvertBackground: [false], startCaps: [], endCaps: [], autoAlign: true, continueThemeAcrossLines: false },
    },
    steps: [...ROW, ["x", "a|b|c"], ["x", "a    |b   |c"], [DOWN, "▶  Custom Text (b)"], ["x", "a    |b|c"]],
    saved: { lines: [[text("a"), text("b", { excludeFromAutoAlign: true }), text("c")], [text("alpha"), text("beta"), text("gamma")]] },
    footer: ["a    |b|c", "alpha|beta|gamma"],
  },
]);
