/** Powerline: segments with a background each, and a glyph between them. */
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { BACKSPACE, bar, BASE, check, DOWN, ENTER, ESC, LEFT, NEW, open, press, RIGHT, ROW, type Scenario, type Step, text, typing, UP, usePrograms, writeSettings } from "./scenarios";
import { settingsFile, withEditor, withHome } from "./programs";

usePrograms();

const RIGHT_ARROW = "\uE0B0";
const LEFT_ARROW = "\uE0B2";
const RIGHT_ROUND = "\uE0B4";
const LEFT_ROUND = "\uE0B6";

const powerline = (more: object = {}): object => ({ powerline: { ...BASE.powerline, enabled: true, theme: "nord-aurora", ...more }, defaultPadding: " " });
const SETUP = open("Powerline", "Powerline Setup");
const SEPARATORS: readonly Step[] = [...SETUP, [ENTER, "Powerline Separator Configuration"]];
const START_CAPS: readonly Step[] = [...SETUP, [DOWN, "▶  Start Cap"], [ENTER, "Powerline Start Cap Configuration"]];
const END_CAPS: readonly Step[] = [...SETUP, [DOWN, "▶  Start Cap"], [DOWN, "▶  End Cap"], [ENTER, "Powerline End Cap Configuration"]];
const THEMES: readonly Step[] = [...SETUP, [DOWN, "▶  Start Cap"], [DOWN, "▶  End Cap"], [DOWN, "▶  Themes"], [ENTER, "Powerline Theme Selection"]];

const greek = { lines: [[text("alpha"), text("beta"), text("gamma")]] };
const five = { lines: [["a", "b", "c", "d", "e"].map((name) => text(name))] };

check("Powerline", [
  {
    feature: "t switches it on",
    start: greek,
    steps: [...SETUP, ["t", "Powerline Mode: Enabled"]],
    saved: powerline(),
    styled: ["[#ffffff on #af5f5f] alpha [#af5f5f on #ffd700]\uE0B0[#000000 on #ffd700] beta [#ffd700 on #5f87d7]\uE0B0[#ffffff on #5f87d7] gamma "],
  },
  {
    feature: "t asks first when there are separators, and keeps them",
    start: { lines: [[text("alpha"), bar(), text("beta")]] },
    steps: [
      ...SETUP,
      ["t", "Powerline mode uses its own separator system."],
      [DOWN, "▶  No"],
      [ENTER, "Powerline Mode: Disabled"],
      ["t", "Powerline mode uses its own separator system."],
      [ENTER, "Powerline Mode: Enabled"],
    ],
    saved: powerline(),
    footer: [` alpha ${RIGHT_ARROW} beta `],
  },
  {
    feature: "t switches it off and remembers the theme",
    start: { ...greek, ...powerline({ theme: "dracula" }) },
    steps: [...SETUP, ["t", "Powerline Mode: Disabled"]],
    saved: { ...powerline({ enabled: false, theme: "dracula" }) },
    styled: [" [#d7d7d7]alpha  [#d7d7d7]beta  [#d7d7d7]gamma "],
  },
  {
    feature: "a aligns the widgets of the rows",
    start: { lines: [[text("a"), text("b"), text("c")], greek.lines[0]], ...powerline() },
    steps: [...SETUP, ["a", "Align Widgets: Enabled"], ["a", "Align Widgets: Disabled"], ["a", "Align Widgets: Enabled"]],
    saved: powerline({ autoAlign: true }),
    footer: [` a     ${RIGHT_ARROW} b    ${RIGHT_ARROW} c     `, ` alpha ${RIGHT_ARROW} beta ${RIGHT_ARROW} gamma `],
  },
  {
    feature: "c continues the theme on the next row",
    start: { lines: [[text("alpha")], [text("beta")]], ...powerline() },
    steps: [...SETUP, ["c", "Continue Theme: Enabled"], ["c", "Continue Theme: Disabled"], ["c", "Continue Theme: Enabled"]],
    saved: powerline({ continueThemeAcrossLines: true }),
    styled: ["[#ffffff on #af5f5f] alpha ", "[#000000 on #ffd700] beta "],
  },
  {
    feature: "a new widget gets a background of its own",
    start: { lines: [[text("alpha", { backgroundColor: "bgRed" }), text("beta", { backgroundColor: "bgBlue" })]], ...powerline() },
    steps: [...ROW, ["a", "[ADD WIDGET]"], ...typing("Search: ", "version"), [ENTER, "▶  Version"]],
    saved: {
      lines: [[
        text("alpha", { backgroundColor: "bgRed" }),
        // Drawn by lot from those that neither neighbour has. Black is never offered.
        { id: NEW, type: "version", backgroundColor: expect.stringMatching(/^bg(Green|Yellow|Magenta|Cyan|White|Bright(Black|Red|Green|Yellow|Blue|Magenta|Cyan|White))$/) },
        text("beta", { backgroundColor: "bgBlue" }),
      ]],
    },
    footer: [` alpha ${RIGHT_ARROW} v0.180.0 ${RIGHT_ARROW} beta `],
  },
]);

check("Powerline Separator", [
  {
    feature: "← and → go through the shapes",
    start: { ...greek, ...powerline() },
    steps: [
      ...SEPARATORS,
      [RIGHT, `▶  1: ${LEFT_ARROW} - Triangle Left [Inverted]`],
      [RIGHT, `▶  1: ${RIGHT_ROUND} - Round Right`],
      [RIGHT, `▶  1: ${LEFT_ROUND} - Round Left [Inverted]`],
      [RIGHT, `▶  1: ${RIGHT_ARROW} - Triangle Right`],
      [LEFT, `▶  1: ${LEFT_ROUND} - Round Left [Inverted]`],
      [ESC, `(${LEFT_ROUND} - Round Left)`],
    ],
    saved: powerline({ separators: [LEFT_ROUND], separatorInvertBackground: [true] }),
    styled: ["[#ffffff on #af5f5f] alpha [#ffd700 on #af5f5f]\uE0B6[#000000 on #ffd700] beta [#5f87d7 on #ffd700]\uE0B6[#ffffff on #5f87d7] gamma "],
  },
  {
    feature: "a and i add one, d deletes it",
    start: { ...greek, ...powerline() },
    steps: [
      ...SEPARATORS,
      ["a", `▶  2: ${RIGHT_ARROW}`],
      [LEFT, `▶  2: ${LEFT_ROUND} - Round Left`],
      ["i", `   3: ${LEFT_ROUND} - Round Left`],
      [RIGHT, `▶  2: ${LEFT_ARROW} - Triangle Left`],
      [UP, "▶  1:"],
      ["d", `▶  1: ${LEFT_ARROW} - Triangle Left`],
      [ESC, "(multiple)"],
    ],
    saved: powerline({ separators: [LEFT_ARROW, LEFT_ROUND], separatorInvertBackground: [true, true] }),
    footer: [` alpha ${LEFT_ARROW} beta ${LEFT_ROUND} gamma `],
  },
  {
    feature: "c goes back to one triangle",
    start: { ...greek, ...powerline({ separators: [LEFT_ROUND, LEFT_ARROW], separatorInvertBackground: [true, true] }) },
    steps: [...SEPARATORS, ["c", `▶  1: ${RIGHT_ARROW} - Triangle Right`]],
    saved: powerline(),
    footer: [` alpha ${RIGHT_ARROW} beta ${RIGHT_ARROW} gamma `],
  },
  {
    feature: "h takes any character by its number",
    start: { ...greek, ...powerline() },
    steps: [...SEPARATORS, ["h", "U+"], ...typing("U+", "25B"), [BACKSPACE, /U\+25 *$/m], ["B", "U+25B"], ["6", "U+25B6"], [ENTER, "▶  1: ▶ - Custom (U+25B6)"]],
    saved: powerline({ separators: ["▶"] }),
    footer: [" alpha ▶ beta ▶ gamma "],
  },
  {
    feature: "t inverts its colours",
    start: { ...greek, ...powerline() },
    steps: [...SEPARATORS, ["t", "[Inverted]"]],
    saved: powerline({ separatorInvertBackground: [true] }),
    styled: ["[#ffffff on #af5f5f] alpha [#ffd700 on #af5f5f]\uE0B0[#000000 on #ffd700] beta [#5f87d7 on #ffd700]\uE0B0[#ffffff on #5f87d7] gamma "],
  },
]);

const caps = (kind: string, steps: readonly Step[], glyphs: readonly [string, string, string, string], saved: (chars: string[]) => object, footer: (cap: string) => string): Scenario[] => [
  {
    feature: `${kind}: a adds one, ← and → go through the shapes`,
    start: { ...greek, ...powerline() },
    steps: [
      ...steps,
      ["a", `▶  1: ${glyphs[0]} - Triangle`],
      [RIGHT, `▶  1: ${glyphs[1]} - Round`],
      [RIGHT, `▶  1: ${glyphs[2]} - Lower Triangle`],
      [RIGHT, `▶  1: ${glyphs[3]} - Diagonal`],
      [RIGHT, `▶  1: ${glyphs[0]} - Triangle`],
      [RIGHT, `▶  1: ${glyphs[1]} - Round`],
      [ESC, `(${glyphs[1]} - Round)`],
    ],
    saved: powerline(saved([glyphs[1]])),
    footer: [footer(glyphs[1])],
  },
  {
    feature: `${kind}: i inserts one, d deletes it, h takes a number`,
    start: { ...greek, ...powerline(saved([glyphs[1]])) },
    steps: [
      ...steps,
      ["i", `▶  1: ${glyphs[0]} - Triangle`],
      ["h", "U+"],
      ...typing("U+", "2588"),
      [ENTER, "▶  1: █ - Custom (U+2588)"],
      [DOWN, "▶  2:"],
      ["d", "▶  1: █ - Custom"],
    ],
    saved: powerline(saved(["█"])),
    footer: [footer("█")],
  },
  {
    feature: `${kind}: c removes them`,
    start: { ...greek, ...powerline(saved([glyphs[0], glyphs[1]])) },
    steps: [...steps, ["c", "(none configured"]],
    saved: powerline(),
    footer: [footer("")],
  },
];
const INSIDE = ` alpha ${RIGHT_ARROW} beta ${RIGHT_ARROW} gamma `;
check("Powerline Caps", [
  ...caps("Start Cap", START_CAPS, [LEFT_ARROW, LEFT_ROUND, "\uE0BA", "\uE0BE"], (startCaps) => ({ startCaps }), (cap) => cap + INSIDE),
  ...caps("End Cap", END_CAPS, [RIGHT_ARROW, RIGHT_ROUND, "\uE0B8", "\uE0BC"], (endCaps) => ({ endCaps }), (cap) => INSIDE + cap),
]);

/** In the order of the menu, and a row of five widgets in each. */
const LOOKS = [
  ["nord", "Arctic, north-bluish color palette", "[#000000 on #5fafaf] a [#5fafaf on #4e4e4e]\uE0B0[#e4e4e4 on #4e4e4e] b [#4e4e4e on #005faf]\uE0B0[#ffffff on #005faf] c [#005faf on #875f87]\uE0B0[#ffffff on #875f87] d [#875f87 on #afd7d7]\uE0B0[#000000 on #afd7d7] e "],
  ["nord-aurora", "Nord theme with aurora colors", "[#ffffff on #af5f5f] a [#af5f5f on #ffd700]\uE0B0[#000000 on #ffd700] b [#ffd700 on #5f87d7]\uE0B0[#ffffff on #5f87d7] c [#5f87d7 on #87af87]\uE0B0[#000000 on #87af87] d [#87af87 on #d787d7]\uE0B0[#000000 on #d787d7] e "],
  ["monokai", "Dark background with vibrant colors", "[#262626 on #afd700] a [#afd700 on #444444]\uE0B0[#eeeeee on #444444] b [#444444 on #d7d787]\uE0B0[#262626 on #d7d787] c [#d7d787 on #af87ff]\uE0B0[#000000 on #af87ff] d [#af87ff on #5fd7ff]\uE0B0[#262626 on #5fd7ff] e "],
  ["solarized", "Precision colors for readability", "[#ffffff on #0087ff] a [#0087ff on #af8700]\uE0B0[#1c1c1c on #af8700] b [#af8700 on #585858]\uE0B0[#e4e4e4 on #585858] c [#585858 on #00afaf]\uE0B0[#000000 on #00afaf] d [#00afaf on #e4e4e4]\uE0B0[#1c1c1c on #e4e4e4] e "],
  ["minimal", "Clean monochrome theme", "[#eeeeee on #585858] a [#585858 on #c6c6c6]\uE0B0[#080808 on #c6c6c6] b [#c6c6c6 on #121212]\uE0B0[#eeeeee on #121212] c [#121212 on #a8a8a8]\uE0B0[#080808 on #a8a8a8] d [#a8a8a8 on #303030]\uE0B0[#d0d0d0 on #303030] e "],
  ["dracula", "Dark theme with purple accents", "[#262626 on #af87ff] a [#af87ff on #dadada]\uE0B0[#262626 on #dadada] b [#dadada on #ff5f87]\uE0B0[#262626 on #ff5f87] c [#ff5f87 on #87d7ff]\uE0B0[#262626 on #87d7ff] d [#87d7ff on #303030]\uE0B0[#ffffff on #303030] e "],
  ["catppuccin", "Soothing pastel theme", "[#262626 on #d787d7] a [#d787d7 on #444444]\uE0B0[#eeeeee on #444444] b [#444444 on #afd787]\uE0B0[#262626 on #afd787] c [#afd787 on #ff8787]\uE0B0[#262626 on #ff8787] d [#ff8787 on #87afff]\uE0B0[#262626 on #87afff] e "],
  ["gruvbox", "Retro groove color scheme", "[#000000 on #d75f5f] a [#d75f5f on #ffaf00]\uE0B0[#262626 on #ffaf00] b [#ffaf00 on #949494]\uE0B0[#262626 on #949494] c [#949494 on #87afaf]\uE0B0[#000000 on #87afaf] d [#87afaf on #afaf00]\uE0B0[#262626 on #afaf00] e "],
  ["onedark", "Atom-inspired dark theme", "[#262626 on #5fafff] a [#5fafff on #3a3a3a]\uE0B0[#c6c6c6 on #3a3a3a] b [#3a3a3a on #87d787]\uE0B0[#262626 on #87d787] c [#87d787 on #ff5f87]\uE0B0[#000000 on #ff5f87] d [#ff5f87 on #d7af87]\uE0B0[#262626 on #d7af87] e "],
  ["tokyonight", "Clean, dark theme inspired by Tokyo nightlife", "[#000000 on #87afff] a [#87afff on #a8a8a8]\uE0B0[#1c1c1c on #a8a8a8] b [#a8a8a8 on #d787d7]\uE0B0[#000000 on #d787d7] c [#d787d7 on #ffd75f]\uE0B0[#1c1c1c on #ffd75f] d [#ffd75f on #5fd7d7]\uE0B0[#1c1c1c on #5fd7d7] e "],
] as const;

check("Powerline Themes", [
  ...LOOKS.map(([theme, description, look], i): Scenario => ({
    feature: theme,
    start: { ...five, ...powerline({ theme: LOOKS[i - 1]?.[0] ?? "custom" }) },
    steps: [...THEMES, [DOWN, description], [ENTER, "Powerline Setup"]],
    saved: powerline({ theme }),
    styled: [look],
  })),
  {
    feature: "Escape keeps the theme there was",
    start: { ...greek, ...powerline({ theme: "nord" }) },
    steps: [...THEMES, [DOWN, "Nord theme with aurora colors"], [DOWN, "Dark background with vibrant colors"], [ESC, "Themes (Nord)"]],
    saved: {},
    footer: [INSIDE],
  },
  {
    feature: "c and then No copies nothing",
    start: { ...greek, ...powerline({ theme: "nord" }) },
    steps: [...THEMES, ["c", "Confirm Customization"], [DOWN, "▶  No"], [ENTER, "Powerline Theme Selection"], [ENTER, "Themes (Nord)"]],
    saved: {},
    footer: [INSIDE],
  },
  {
    feature: "c copies the colours to the widgets",
    start: { lines: [[text("alpha", { color: "red", merge: true }), text("beta"), text("gamma")]], ...powerline({ theme: "nord" }) },
    steps: [
      ...THEMES,
      ["c", "Confirm Customization"],
      [DOWN, "▶  No"],
      [ENTER, "Powerline Theme Selection"],
      ["c", "Confirm Customization"],
      [ENTER, "Themes (Custom)"],
    ],
    saved: {
      lines: [[
        text("alpha", { merge: true, color: "ansi256:16", backgroundColor: "ansi256:73" }),
        text("beta", { color: "ansi256:16", backgroundColor: "ansi256:73" }),
        text("gamma", { color: "ansi256:254", backgroundColor: "ansi256:239" }),
      ]],
      ...powerline({ theme: "custom" }),
    },
    styled: ["[#000000 on #5fafaf] alpha  beta [#5fafaf on #4e4e4e]\uE0B0[#e4e4e4 on #4e4e4e] gamma "],
  },
]);

test.concurrent("Powerline > i asks before it installs fonts, and No installs nothing", () =>
  // A git that only leaves a trace: should No ever install, nothing may be downloaded.
  withHome({ git: 'echo "$*" >> "$HOME/git-was-run"; exit 1' }, async (home) => {
    writeSettings(home, JSON.stringify({ ...BASE, ...greek }));
    await withEditor(home, {}, async (editor) => {
      await press(editor, [
        ...SETUP,
        ["i", "Install Powerline fonts?"],
        [DOWN, "▶  No"],
        [ENTER, "Powerline Mode: Disabled"],
        ["i", "Install Powerline fonts?"],
        [ESC, "Powerline Mode: Disabled"],
      ]);
      expect(await editor.exits("\x03")).toBe(0);
    });
    expect(existsSync(join(home.root, "git-was-run"))).toBe(false);
    expect(await Bun.file(settingsFile(home)).json()).toEqual({ ...BASE, ...greek });
  }));
