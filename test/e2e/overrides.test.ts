/** Global Overrides and Terminal Width: what holds for every row. */
import { test } from "bun:test";
import { BACKSPACE, bar, BASE, check, DOWN, edit, ENTER, ESC, expectKnownBug, halfIdle, LEFT, open, press, RIGHT, type Scenario, type Step, text, typing, UP, usePrograms, widget } from "./scenarios";

usePrograms();

const MENU = open("Global Overrides", "Configure rendering-wide padding");
const pair = { lines: [[text("alpha"), text("beta")]] };
const barred = { lines: [[text("alpha", { color: "red" }), bar(), text("beta")]] };

check("Global Overrides", [
  {
    feature: "o makes everything bold",
    start: pair,
    steps: [...MENU, ["o", "Global Bold: Enabled"], ["o", "Global Bold: Disabled"], ["o", "Global Bold: Enabled"]],
    saved: { globalBold: true },
    styled: ["[#d7d7d7 bold]alphabeta"],
  },
  {
    feature: "m drops every label",
    start: { lines: [[widget("thinking-effort"), bar(), widget("context-length")]] },
    steps: [...MENU, ["m", "Minimalist Mode: Enabled"]],
    saved: { minimalistMode: true },
    footer: ["high | 19.3k"],
  },
  {
    feature: "n sets the style of each kind of number",
    start: { lines: [[widget("context-length"), bar(), widget("output-speed", { metadata: { windowSeconds: "600" } }), bar({ id: "second" }), widget("context-percentage-usable"), bar({ id: "third" }), widget("free-memory")]] },
    codex: halfIdle(),
    steps: [
      ...MENU,
      ["n", "▶   token: precise (default)"],
      [RIGHT, "▶   token: compact"],
      [RIGHT, "▶   token: whole"],
      [DOWN, "▶   speed: precise (default)"],
      [LEFT, "▶   speed: compact"],
      [DOWN, "▶ percent: precise (default)"],
      [RIGHT, "▶ percent: compact"],
      [RIGHT, "▶ percent: whole"],
      [RIGHT, "▶ percent: precise (default)"],
      [RIGHT, "▶ percent: compact"],
      [RIGHT, "▶ percent: whole"],
      [UP, "▶   speed: compact"],
      [DOWN, "▶ percent: whole"],
      [DOWN, "▶  memory: precise (default)"],
      [RIGHT, "▶  memory: compact"],
      [RIGHT, "▶  memory: whole"],
      [ESC, "Number Formatting: customized (n)"],
    ],
    saved: { numberFormat: { token: { style: "whole" }, speed: { style: "compact" }, percent: { style: "whole" }, memory: { style: "whole" } } },
    footer: [/^Ctx: 19k \| Out: 1k t\/s \| Ctx\(u\) Used: 9% \| Mem: \d+[GM]\/\d+[GM]$/],
  },
  {
    feature: "p sets the padding, d its side",
    start: pair,
    steps: [
      ...MENU,
      ["p", /^Default Padding$/m],
      ["..", /^\.\. *$/m],
      [BACKSPACE, /^\. *$/m],
      [ENTER, 'Default Padding: "." (p)'],
      ["d", "Padding Side: left"],
      ["d", "Padding Side: right"],
      ["d", "Padding Side: both"],
      ["d", "Padding Side: left"],
    ],
    saved: { defaultPadding: ".", defaultPaddingSide: "left" },
    footer: [".alpha.beta"],
  },
  {
    feature: "p with nothing removes the padding",
    start: { ...pair, defaultPadding: ".", defaultPaddingSide: "right" },
    steps: [...MENU, ["p", /Default Padding\n\. *$/m], [BACKSPACE, /Default Padding\n *$/m], [ENTER, "Default Padding: none (p)"]],
    saved: { defaultPadding: undefined },
    footer: ["alphabeta"],
  },
  {
    feature: "s sets a separator between all widgets",
    start: pair,
    steps: [...MENU, ["s", /^Default Separator$/m], ["|", /^\| *$/m], [ESC, "Default Separator: none (s)"], ["s", /^Default Separator$/m], ["-", /^- *$/m], [ENTER, 'Default Separator: "-" (s)']],
    saved: { defaultSeparator: "-" },
    footer: ["alpha - beta"],
  },
  {
    feature: "s asks before it removes the separators there are",
    start: barred,
    steps: [
      ...MENU,
      ["s", /^Default Separator$/m], [",", /^, *$/m],
      [ENTER, "Setting a default separator removes manual separators. Continue?"],
      [DOWN, "▶  No"],
      [ENTER, "Default Separator: none (s)"],
      ["s", /^Default Separator$/m], [",", /^, *$/m],
      [ENTER, "Setting a default separator removes manual separators. Continue?"],
      [ENTER, 'Default Separator: "," (s)'],
    ],
    saved: { defaultSeparator: ",", lines: [[text("alpha", { color: "red" }), text("beta")]] },
    footer: ["alpha, beta"],
  },
  {
    feature: "i gives separators the colour of the widget before them",
    start: barred,
    steps: [...MENU, ["i", "Inherit Separator Colors: Enabled"], ["i", "Inherit Separator Colors: Disabled"], ["i", "Inherit Separator Colors: Enabled"]],
    saved: { inheritSeparatorColors: true },
    styled: ["[#d70000]alpha | [#d7d7d7]beta"],
  },
  {
    feature: "f goes through the foregrounds",
    start: pair,
    steps: [...MENU, ["f", "Override FG: black"], ["f", "Override FG: red"]],
    saved: { overrideForegroundColor: "red" },
    styled: ["[#d70000]alphabeta"],
  },
  {
    feature: "x clears the foreground",
    start: { ...pair, overrideForegroundColor: "red" },
    steps: [...MENU, ["x", "Override FG: none"]],
    saved: { overrideForegroundColor: undefined },
    styled: ["[#d7d7d7]alphabeta"],
  },
  {
    feature: "b goes through the backgrounds",
    start: pair,
    steps: [...MENU, ["b", "Override BG: bgBlack"], ["b", "Override BG: bgRed"]],
    saved: { overrideBackgroundColor: "bgRed" },
    styled: ["[#d7d7d7 on #d70000]alphabeta"],
  },
  {
    feature: "c clears the background",
    start: { ...pair, overrideBackgroundColor: "bgRed" },
    steps: [...MENU, ["c", "Override BG: none"]],
    saved: { overrideBackgroundColor: undefined },
    styled: ["[#d7d7d7]alphabeta"],
  },
  {
    feature: "g offers every gradient",
    start: { lines: [[text("ab")]] },
    steps: [
      ...MENU,
      ["g", "▶ atlas\n  cristal\n  teen\n  mind\n  morning\n  vice\n  passion\n  fruit\n  instagram\n  retro\n  summer\n  rainbow\n  pastel\n  Custom (two hex stops)"],
      [DOWN, "▶ cristal"], [DOWN, "▶ teen"], [DOWN, "▶ mind"], [DOWN, "▶ morning"], [UP, "▶ mind"], [DOWN, "▶ morning"],
      [ENTER, "Override FG: gradient:morning"],
    ],
    saved: { overrideForegroundColor: "gradient:morning" },
    // #ff5f6d and #ffc371, as near as 256 colours come.
    styled: ["[#ff8787]a[#ffd787]b"],
  },
  {
    feature: "g takes two colours of one's own",
    start: { lines: [[text("ab")]] },
    steps: [
      ...MENU,
      ["g", "▶ atlas"],
      [UP, "▶ Custom (two hex stops)"],
      [ENTER, "Enter START hex color:"],
      ...typing("#", "F0"),
      [ESC, "Select Gradient"],
      [ENTER, "Enter START hex color:"],
      ...typing("#", "FF000"),
      [BACKSPACE, "#FF00__"],
      ["0", "#FF000_"],
      ["0", "#FF0000"],
      [ENTER, "Enter END hex color:\nStart: #FF0000\n#______"],
      ["0", "#0_____"], ["0", "#00____"], ["0", "#000___"], ["0", "#0000__"], ["F", "#0000F_"], ["F", "#0000FF"],
      [ENTER, "Override FG: gradient:FF0000-0000FF"],
    ],
    saved: { overrideForegroundColor: "gradient:FF0000-0000FF" },
    styled: ["[#ff0000]a[#0000ff]b"],
  },
  {
    feature: "with Powerline on, what it ignores is not offered",
    start: { ...pair, powerline: { ...BASE.powerline, enabled: true }, overrideForegroundColor: "red" },
    steps: [
      ...open("Global Overrides", "Override BG: disabled while Powerline is active\nDefault Separator: disabled while Powerline is active\nEscape"),
      ["o", "Global Bold: Enabled"],
      ["f", "Override FG: green"],
    ],
    saved: { globalBold: true, overrideForegroundColor: "green" },
    styled: ["[#5faf00 bold]alpha[bold]\uE0B0[#5faf00 bold]beta"],
  },
]);

const LEAVING = [
  ["Global Overrides", [...MENU, ["o", "Global Bold: Enabled"]]],
  ["Lines", [...open("Lines", "Edit Lines"), ["m", "[MOVE MODE]"], [DOWN, "◆  Line 2"], [ENTER, "Enter to edit; (a)dd"]]],
] as const satisfies readonly (readonly [string, readonly Step[]])[];
for (const [entry, change] of LEAVING) {
  test.concurrent(`Known bug: ${entry} says that Escape cancels, and it keeps the changes`, () =>
    edit({ lines: [pair.lines[0], []] }, async (editor) => {
      await press(editor, change);
      const cancels = editor.screen().includes("Escape to cancel");
      await press(editor, [[ESC, "Main Menu"]]);
      expectKnownBug(cancels && editor.screen().includes("Main Menu (unsaved changes)"), { now: true, wanted: false });
    }));
}

/**
 * The provider asks these for the terminal of a `codex` in its folder, and for its width: here one of
 * 100 columns. The provider itself stands for that codex, as it runs in the folder too.
 */
const TERMINAL = {
  ps: 'echo "$PPID pts/7 codex"',
  lsof: `printf 'p%s\\nn%s\\n' "$PPID" "$(pwd -P)"`,
  stty: "echo 24 100",
};
const WIDTH = open("Terminal Width", "Where long rows are cut");
const spread = { lines: [[text("alpha"), widget("flex-separator"), text("omega")]] };
const across = (columns: number): string => `alpha${" ".repeat(columns - 10)}omega`;
const THRESHOLD: readonly Step[] = [[DOWN, "▶  Full width minus 40"], [DOWN, "▶  Full width until compact"], [ENTER, "Enter compact threshold (1-99): 60%"]];

const widths: Scenario[] = [
  {
    feature: "full width always",
    start: { ...spread, flexMode: "full-minus-40" },
    steps: [...WIDTH, [UP, "▶  Full width always (default)"], [ENTER, "▶  Full width always (active)"]],
    saved: { flexMode: "full" },
    footer: ["alpha<->omega"],
  },
  {
    feature: "full width minus 40",
    start: spread,
    steps: [...WIDTH, [DOWN, "▶  Full width minus 40"], [ENTER, "▶  Full width minus 40 (active)"]],
    saved: { flexMode: "full-minus-40" },
    footer: [across(60)],
  },
  {
    feature: "until compact, once the threshold is right, and past it",
    start: spread,
    steps: [
      ...WIDTH, ...THRESHOLD,
      [BACKSPACE, "(1-99): 6%"], [BACKSPACE, "(1-99): %"],
      [ENTER, "Please enter a valid number"],
      ["0", "(1-99): 0%"],
      [ENTER, "Value must be between 1 and 99 (you entered 0)"],
      [BACKSPACE, "(1-99): %"],
      ["2", "(1-99): 2%"],
      [ENTER, "Full width until compact (threshold 2%, active)"],
    ],
    saved: { flexMode: "full-until-compact", compactThreshold: 2 },
    footer: [across(60)],
  },
  {
    feature: "until compact, and not there yet",
    start: spread,
    steps: [...WIDTH, ...THRESHOLD, [ENTER, "Full width until compact (threshold 60%, active)"], [ESC, "Main Menu"]],
    saved: { flexMode: "full-until-compact" },
    footer: [across(94)],
  },
  {
    feature: "Escape leaves the threshold and the mode alone",
    start: spread,
    steps: [...WIDTH, ...THRESHOLD, [BACKSPACE, "(1-99): 6%"], [ESC, "Full width until compact (threshold 60%)"], [ESC, "Main Menu"]],
    saved: {},
    footer: ["alpha<->omega"],
  },
];
check("Terminal Width", widths.map((scenario) => ({ ...scenario, programs: TERMINAL })));
