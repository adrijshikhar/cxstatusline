/** The keys that belong to one kind of widget, pressed in the row editor. */
import { expect, test } from "bun:test";
import { statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { git } from "../live/footer-setup";
import { readFooter } from "./programs";
import { BACKSPACE, bar, check, CTRL_LEFT, CTRL_RIGHT, DELETE, DOWN, edit, ENTER, ESC, expectKnownBug, footerStyled, halfIdle, LEFT, press, RIGHT, ROW, type Scenario, SHIFT_TAB, type Step, TAB, text, typing, UP, usePrograms, widget } from "./scenarios";

usePrograms();

const one = (type: string, more: object = {}): object => ({ lines: [[widget(type, more)]] });

check("Label (e)", [
  {
    feature: "e edits the label, wherever the cursor is",
    start: one("thinking-effort"),
    steps: [
      ...ROW,
      ["e", '(default: "Thinking: ")'],
      [CTRL_LEFT + "[", '"[Thinking:'],
      [CTRL_RIGHT + "]", '"[Thinking: ]'],
      [LEFT + "+", '"[Thinking: +]'],
      [ENTER, '▶  Thinking Effort (label: "[Thinking: +]")'],
    ],
    saved: one("thinking-effort", { metadata: { label: "[Thinking: +]" } }),
    footer: ["[Thinking: +]high"],
  },
  {
    feature: "Tab puts the default label back, and Escape leaves it alone",
    start: { lines: [[widget("version", { metadata: { label: "v" } }), widget("thinking-effort", { metadata: { label: "T " } })]] },
    steps: [
      ...ROW,
      ["e", "Tab reset to default"],
      ["!", '"v!'],
      [ESC, '▶  Version (label: "v")'],
      [DOWN, '▶  Thinking Effort (label: "T ")'],
      ["e", "Tab reset to default"],
      [TAB, /▶  Thinking Effort$/m],
    ],
    saved: { lines: [[widget("version", { metadata: { label: "v" } }), widget("thinking-effort")]] },
    footer: ["v0.180.0Thinking: high"],
  },
]);

check("Custom Text", [
  {
    feature: "e edits the text",
    start: { lines: [[text("alpha")]] },
    steps: [
      ...ROW,
      ["e", "Enter custom text: alpha"],
      [BACKSPACE + BACKSPACE, /custom text: alp *$/m],
      [CTRL_LEFT + "<", "custom text: <alp"],
      [CTRL_RIGHT + ">", "custom text: <alp>"],
      [ENTER, "▶  Custom Text (<alp>)"],
      ["e", "Enter custom text: <alp>"],
      ["x", "Enter custom text: <alp>x"],
      [ESC, "▶  Custom Text (<alp>)"],
    ],
    saved: { lines: [[{ id: "alpha", type: "custom-text", customText: "<alp>" }]] },
    footer: ["<alp>"],
  },
  {
    feature: "h hides it with the widget it is merged with",
    start: { lines: [[text("name=", { merge: true }), widget("session-name"), text("end")]] },
    codex: (snapshot) => { snapshot.thread.name = null; },
    steps: [
      ...ROW,
      ["h", "[ ] when merge target is hidden"],
      [" ", "[x] when merge target is hidden"],
      [ESC, /▶  Custom Text \(name=\)$/m],
      ["h", "[ ] when merge target is hidden"],
      [" ", "[x] when merge target is hidden"],
      [" ", "[ ] when merge target is hidden"],
      [" ", "[x] when merge target is hidden"],
      [ENTER, "▶  Custom Text (name=) (hide: merge-target-hidden)"],
    ],
    saved: { lines: [[text("name=", { merge: true, metadata: { hide: "merge-target-hidden" } }), widget("session-name"), text("end")]] },
    footer: ["end"],
  },
]);

check("Custom Symbol", [
  {
    feature: "e takes one character, an emoji too",
    start: one("custom-symbol"),
    steps: [
      ...ROW,
      ["e", "Enter custom symbol: (empty)"],
      ["a", "Enter custom symbol: a"],
      ["👩‍💻", "Enter custom symbol: 👩‍💻"],
      [BACKSPACE, "Enter custom symbol: (empty)"],
      ["★", "Enter custom symbol: ★"],
      [ENTER, "▶  Custom Symbol (★)"],
    ],
    saved: one("custom-symbol", { customSymbol: "★" }),
    footer: ["★"],
  },
  {
    feature: "h hides it with the widget it is merged with",
    start: { lines: [[widget("custom-symbol", { customSymbol: "★", merge: true }), widget("session-name"), text("end")]] },
    codex: (snapshot) => { snapshot.thread.name = null; },
    steps: [...ROW, ["h", "[ ] when merge target is hidden"], [" ", "[x]"], [ENTER, "▶  Custom Symbol (★) (hide: merge-target-hidden)"]],
    saved: { lines: [[widget("custom-symbol", { customSymbol: "★", merge: true, metadata: { hide: "merge-target-hidden" } }), widget("session-name"), text("end")]] },
    footer: ["end"],
  },
]);

const RED = `printf '\\033[31mred\\033[0m'`;
/** Prints how often it has run, and leaves a file that says when. */
const COUNT = "echo x >> runs; n=$(grep -c x runs); touch run$n; echo $n";
check("Custom Command", [
  {
    feature: "e edits the command, whose output the footer shows",
    start: one("custom-command"),
    steps: [
      ...ROW,
      ["e", "Enter command:"],
      ...typing("Enter command: ", "echo min"),
      [LEFT, { cursor: "n" }],
      [LEFT, { cursor: "i" }],
      [RIGHT, { cursor: "n" }],
      [LEFT, { cursor: "i" }],
      [BACKSPACE, "Enter command: echo in"],
      ["b", "Enter command: echo bin"],
      [DELETE, "Enter command: echo bn"],
      ["i", "Enter command: echo bin"],
      [ENTER, "▶  Custom Command (echo bin)"],
      ["e", "Enter command: echo bin"],
      ["x", "Enter command: echo binx"],
      [ESC, "▶  Custom Command (echo bin)"],
    ],
    saved: one("custom-command", { commandPath: "echo bin" }),
    footer: ["bin"],
  },
  {
    feature: "w cuts it to a width",
    start: one("custom-command", { commandPath: "echo abcdefghij" }),
    steps: [
      ...ROW,
      ["w", "Enter max width (blank for no limit):"],
      ...typing("(blank for no limit): ", "68"),
      [BACKSPACE, /limit\): 6$/m],
      [ENTER, "(max:6)"],
    ],
    saved: one("custom-command", { commandPath: "echo abcdefghij", maxWidth: 6 }),
    footer: ["abc..."],
  },
  {
    feature: "f runs it again at an interval, though nothing else changed",
    start: one("custom-command", { commandPath: COUNT }),
    steps: [...ROW, ["f", "Enter refresh interval in ms (1000-86400000, blank for uncached):"], ...typing("for uncached): ", "1000"), [ENTER, "(refresh: 1000ms)"]],
    saved: one("custom-command", { commandPath: COUNT, refreshMs: 1000 }),
    footer: ["2"],
    after: (home) => {
      const [first, second] = ["run1", "run2"].map((name) => statSync(join(home.project, name)).mtimeMs);
      expect(second! - first!).toBeGreaterThanOrEqual(1000);
    },
  },
  {
    feature: "w and f left empty take the width and the interval away",
    start: one("custom-command", { commandPath: "echo abcdefghij", maxWidth: 6, refreshMs: 1000 }),
    steps: [
      ...ROW,
      ["w", "(blank for no limit): 6"],
      [BACKSPACE, /limit\): *$/m],
      [ENTER, "(refresh: 1000ms)"],
      ["f", "for uncached): 1000"],
      ...["100", "10", "1", ""].map((rest): Step => [BACKSPACE, new RegExp(`uncached\\): ${rest} *$`, "m")]),
      [ENTER, /▶  Custom Command \(echo abcdefghij\)$/m],
    ],
    saved: one("custom-command", { commandPath: "echo abcdefghij" }),
    footer: ["abcdefghij"],
  },
  {
    feature: "p keeps the colours of its output",
    start: one("custom-command", { commandPath: RED, color: "blue" }),
    steps: [...ROW, ["p", "(preserve)"]],
    saved: one("custom-command", { commandPath: RED, color: "blue", preserveColors: true }),
    styled: ["[red]red"],
  },
]);

check("Thinking Effort", [
  {
    feature: "b goes through the brackets",
    start: one("thinking-effort"),
    steps: [...ROW, ["b", "(brackets ())"], ["b", "(brackets [])"], ["b", "(brackets {})"], ["b", "(brackets <>)"], ["b", /▶  Thinking Effort$/m], ["b", "(brackets ())"], ["b", "(brackets [])"]],
    saved: one("thinking-effort", { metadata: { brackets: "[]" } }),
    footer: ["[Thinking: high]"],
  },
  {
    feature: "Escape leaves the row that c wants to clear",
    start: one("thinking-effort"),
    steps: [...ROW, ["c", "Clear every widget from Line 1?"], [ESC, "Edit Line 1"]],
    saved: {},
    footer: ["Thinking: high"],
  },
]);

test.concurrent("Known bug: Thinking Effort offers c for (c)olors, and c asks to clear the row", () =>
  edit(one("thinking-effort"), async (editor) => {
    await press(editor, [...ROW, ["c", /\(level colors\)|Clear every widget/]]);
    expectKnownBug(/\(level colors\)|Clear every widget/.exec(editor.screen())?.[0], { now: "Clear every widget", wanted: "(level colors)" });
  }));

test.concurrent("Known bug: the footer writes the codes of the level colours instead of using them", () =>
  edit(one("thinking-effort", { metadata: { levelColors: "true" } }), async (_, home) => {
    expectKnownBug(footerStyled(await readFooter(home, () => {}, () => true)), {
      now: ["[#875f87]Thinking: [38;5;178mhigh[39m"],
      wanted: ["[#875f87]Thinking: [#d7af00]high"],
    });
  }));

check("Sandbox Status", [
  {
    feature: "f goes through the formats",
    start: one("sandbox-status"),
    steps: [...ROW, ["f", "(text)"], ["f", "(word)"], ["f", "(glyph)"], ["f", "(text)"], ["f", "(word)"]],
    saved: one("sandbox-status", { metadata: { format: "word" } }),
    footer: ["Sandbox: ON"],
  },
  {
    feature: "n uses a Nerd Font glyph",
    start: one("sandbox-status"),
    steps: [...ROW, ["n", "(glyph, nerd font)"], ["n", "(glyph)"], ["n", "(glyph, nerd font)"]],
    saved: one("sandbox-status", { metadata: { nerdFont: "true" } }),
    footer: ["SB: \uF023"],
  },
]);

const onBranch = (home: Parameters<NonNullable<Scenario["before"]>>[0]): void => git(home, "checkout", "-q", "-b", "feature/login/form");
const outsideGit: Scenario["codex"] = (snapshot) => { snapshot.thread.workspace.cwd = dirname(snapshot.thread.workspace.cwd); };

check("Git", [
  {
    feature: "Git Branch: f shortens the branch",
    start: one("git-branch"),
    before: onBranch,
    steps: [...ROW, ["f", "▶  Git Branch (fish-style)"]],
    saved: one("git-branch", { metadata: { fishStyle: "true" } }),
    footer: ["⎇ f/l/form"],
  },
  {
    feature: "Git Branch: w cuts it to a width",
    start: one("git-branch"),
    before: onBranch,
    steps: [...ROW, ["w", "Enter max width"], ...typing("(blank for no limit): ", "12"), [ENTER, "▶  Git Branch (max:12)"]],
    saved: one("git-branch", { maxWidth: 12 }),
    footer: ["⎇ feature..."],
  },
  {
    feature: "Git Branch: g changes the glyph",
    start: one("git-branch"),
    steps: [...ROW, ["g", "Glyph: ⎇ (default: ⎇)"], ["B", "Glyph: B (default: ⎇)"], [BACKSPACE, "Glyph: (none)"], [TAB, "Glyph: ⎇ (default"], ["*", "Glyph: * (default"], [ENTER, "* main"]],
    saved: one("git-branch", { character: "*" }),
    footer: ["* main"],
  },
  {
    feature: "Git Changes: g changes both glyphs",
    start: one("git-changes"),
    before: (home) => {
      writeFileSync(join(home.project, "new.txt"), "one\ntwo\n");
      git(home, "add", ".");
    },
    steps: [
      ...ROW,
      ["g", "▶   Insertions symbol: + (default: +)"],
      [SHIFT_TAB, "Deletions symbol: (none)"],
      ["a", "Insertions symbol: a"],
      [DOWN, "▶    Deletions symbol: (none)"],
      ["d", "Deletions symbol: d"],
      [UP, "▶   Insertions symbol: a"],
      [ENTER, "(a42,d10)"],
    ],
    saved: one("git-changes", { metadata: { symbolInsertions: "a", symbolDeletions: "d" } }),
    footer: ["(a2,d0)"],
  },
  {
    feature: "Git Root Dir: w cuts it to a width",
    start: one("git-root-dir"),
    steps: [...ROW, ["w", "Enter max width"], ...typing("(blank for no limit): ", "5"), [ENTER, "▶  Git Root Dir (max:5)"]],
    saved: one("git-root-dir", { maxWidth: 5 }),
    footer: ["pr..."],
  },
  {
    // Codex takes no links in a footer: only the settings and the preview show it.
    feature: "Git Root Dir: l goes through the editors a click opens",
    start: one("git-root-dir"),
    steps: [...ROW, ["l", "(link-vscode)"], ["l", "(link-cursor)"], ["l", "(link-zed)"], ["l", /▶  Git Root Dir$/m], ["l", "(link-vscode)"], ["l", "(link-cursor)"]],
    saved: one("git-root-dir", { metadata: { linkToIDE: "cursor" } }),
    footer: ["project"],
  },
  {
    feature: "h hides each of them outside a repository",
    start: { lines: [[widget("git-branch"), widget("git-changes"), widget("git-root-dir"), text("end")]] },
    codex: outsideGit,
    steps: [
      ...ROW,
      ["h", "[ ] when not in a git repo"], [" ", "[x] when not in a git repo"], [ENTER, "▶  Git Branch (hide: no-git)"],
      [DOWN, "▶  Git Changes"],
      ["h", "[ ] when not in a git repo"], [" ", "[x] when not in a git repo"], [ENTER, "▶  Git Changes (hide: no-git)"],
      [DOWN, "▶  Git Root Dir"],
      ["h", "[ ] when not in a git repo"], [" ", "[x] when not in a git repo"], [ENTER, "▶  Git Root Dir (hide: no-git)"],
    ],
    saved: { lines: [[widget("git-branch", { metadata: { hide: "no-git" } }), widget("git-changes", { metadata: { hide: "no-git" } }), widget("git-root-dir", { metadata: { hide: "no-git" } }), text("end")]] },
    footer: ["end"],
  },
]);

const inFolder: Scenario["codex"] = (snapshot) => { snapshot.thread.workspace.cwd += "/source/deep/folder"; };
check("Current Working Dir", [
  {
    feature: "h writes the home folder as ~",
    start: one("current-working-dir"),
    codex: inFolder,
    steps: [...ROW, ["h", "▶  Current Working Dir (~)"], ["h", /▶  Current Working Dir$/m], ["h", "▶  Current Working Dir (~)"]],
    saved: one("current-working-dir", { metadata: { abbreviateHome: "true" } }),
    footer: ["cwd: ~/project/source/deep/folder"],
  },
  {
    feature: "s keeps the last folders",
    start: one("current-working-dir"),
    codex: inFolder,
    steps: [...ROW, ["s", "Enter number of segments to display"], ...typing("(blank for full path): ", "2"), [ENTER, "▶  Current Working Dir (segments: 2)"]],
    saved: one("current-working-dir", { metadata: { segments: "2" } }),
    footer: ["cwd: .../deep/folder"],
  },
  {
    feature: "s left empty shows the whole path",
    start: one("current-working-dir", { metadata: { segments: "2", abbreviateHome: "true" } }),
    codex: inFolder,
    steps: [...ROW, ["s", "(blank for full path): 2"], [BACKSPACE, /full path\): *$/m], [ENTER, "▶  Current Working Dir (~)"]],
    saved: one("current-working-dir", { metadata: { abbreviateHome: "true" } }),
    footer: ["cwd: ~/project/source/deep/folder"],
  },
  {
    feature: "f shortens it as fish does, instead of ~ and segments",
    start: one("current-working-dir", { metadata: { segments: "2", abbreviateHome: "true" } }),
    codex: inFolder,
    steps: [...ROW, ["f", "▶  Current Working Dir (fish-style)"]],
    saved: one("current-working-dir", { metadata: { fishStyle: "true" } }),
    footer: ["cwd: ~/p/s/d/folder"],
  },
  {
    // Codex takes no links in a footer: only the settings and the preview show it.
    feature: "l goes through what a click opens",
    start: one("current-working-dir", { metadata: { segments: "1" } }),
    codex: inFolder,
    steps: [...ROW, ["l", "link: file"], ["l", "link: VS Code"], ["l", "link: Cursor"], ["l", "link: Zed"], ["l", "▶  Current Working Dir (segments: 1)"], ["l", "link: file"], ["l", "link: VS Code"]],
    saved: one("current-working-dir", { metadata: { segments: "1", linkTo: "vscode" } }),
    footer: ["cwd: .../folder"],
  },
  {
    feature: "g puts a glyph before it",
    start: one("current-working-dir", { metadata: { segments: "1" } }),
    codex: inFolder,
    steps: [...ROW, ["g", "Glyph: (none)"], ["@", "Glyph: @"], [ENTER, "@ cwd: "]],
    saved: one("current-working-dir", { character: "@", metadata: { segments: "1" } }),
    footer: ["@ cwd: .../folder"],
  },
]);

const minutes = (count: number): number => count * 60;
const FIVE_HOURS_LEFT = minutes(2 * 60 + 30) + 54;
const WEEK_LEFT = minutes((3 * 24 + 4) * 60 + 5) + 50;

/** Both limits end this long after the read: 2 h 30 m and 3 d 4 h 5 m. */
const soon: Scenario["codex"] = (snapshot) => {
  const now = Math.floor(Date.now() / 1000);
  const [limit] = snapshot.account.rate_limits;
  limit.primary_limit.resets_at = now + FIVE_HOURS_LEFT;
  limit.secondary_limit.resets_at = now + WEEK_LEFT;
};
/** Both end on Sunday, 16 March 2031 at 8:30 UTC. */
const onSunday: Scenario["codex"] = (snapshot) => {
  const [limit] = snapshot.account.rate_limits;
  limit.primary_limit.resets_at = limit.secondary_limit.resets_at = Date.UTC(2031, 2, 16, 8, 30) / 1000;
};

/** The two reset timers are a copy of each other, so each gets every scenario. */
const timer = (type: string, name: string, label: string, left: { long: string; short: string; hours: string; bar: string }): Scenario[] => [
  {
    feature: "s writes a short time, o only hours",
    start: one(type),
    codex: soon,
    steps: [...ROW, ["s", `▶  ${name} (compact)`], ["o", `▶  ${name} (compact, hours only)`]],
    saved: one(type, { metadata: { compact: "true", hours: "true" } }),
    footer: [`${label}: ${left.hours}`],
  },
  {
    feature: "s and o again put it back",
    start: one(type, { metadata: { compact: "true", hours: "true" } }),
    codex: soon,
    steps: [...ROW, ["s", `▶  ${name} (hours only)`], ["o", new RegExp(`▶  ${name}$`, "m")]],
    saved: one(type, { metadata: { compact: "false", hours: "false" } }),
    footer: [`${label}: ${left.long}`],
  },
  {
    feature: "p goes through the bars, v fills them the other way",
    start: one(type),
    codex: soon,
    steps: [...ROW, ["p", "(long bar)"], ["p", "(medium bar)"], ["p", "(short bar)"], ["p", "(short bar only)"], ["p", "━"], ["p", `${label}: `], ["p", "(long bar)"], ["p", "(medium bar)"], ["v", "(medium bar, inverted)"]],
    saved: one(type, { metadata: { display: "progress-short", invert: "true" } }),
    footer: [`${label} ${left.bar}`],
  },
  {
    feature: "t shows the date, f in 12 hours, w with the weekday",
    start: one(type),
    codex: onSunday,
    steps: [...ROW, ["t", "(date)"], ["f", "(date, 12hr)"], ["w", "(date, 12hr, weekday)"]],
    saved: one(type, { metadata: { absolute: "true", hour12: "true", weekday: "true" } }),
    footer: [`${label}: Sun 8:30 AM UTC`],
  },
  {
    feature: "z changes the time zone, found by the search",
    start: one(type, { metadata: { absolute: "true" } }),
    codex: onSunday,
    steps: [...ROW, ["z", ">  UTC"], [DOWN, ">  Local"], [UP, ">  UTC"], [DOWN, ">  Local"], [ESC, `${name} (date)`], ["z", ">  UTC"], ...typing("Search: ", "tokyo"), [ENTER, "(date, tz: Asia/Tokyo)"]],
    saved: one(type, { metadata: { absolute: "true", timezone: "Asia/Tokyo" } }),
    footer: [`${label}: 2031-03-16 17:30 GMT+9`],
  },
  {
    feature: "l changes the language, with the arrows too",
    start: one(type, { metadata: { absolute: "true", weekday: "true" } }),
    codex: onSunday,
    steps: [...ROW, ["l", ">  en-US"], ...typing("Search: ", "french"), [DOWN, ">  fr-CA"], [UP, ">  fr-FR"], [ESC, "(date, weekday)"], ["l", ">  en-US"], ...typing("Search: ", "japan"), [ENTER, "(date, weekday, locale: ja-JP)"]],
    saved: one(type, { metadata: { absolute: "true", weekday: "true", locale: "ja-JP" } }),
    footer: [`${label}: 日 8:30 UTC`],
  },
  {
    feature: "h hides it without data",
    start: { lines: [[widget(type), text("end")]] },
    codex: (snapshot) => { snapshot.account.rate_limits = []; },
    steps: [...ROW, ["h", "[ ] when usage data is unavailable"], [" ", "[x]"], [ENTER, `▶  ${name} (hide: no-data)`]],
    saved: { lines: [[widget(type, { metadata: { hide: "no-data" } }), text("end")]] },
    footer: ["end"],
  },
];
check("5h Reset Timer", timer("five-hour-reset-timer", "5h Reset Timer", "5h Reset", { long: "2hr 30m", short: "2h30m", hours: "2h30m", bar: "[████████░░░░░░░░] 50.3%" }));
check("Weekly Reset Timer", timer("weekly-reset-timer", "Weekly Reset Timer", "Weekly Reset", { long: "3d 4hr 5m", short: "3d4h5m", hours: "76h5m", bar: "[███████░░░░░░░░░] 45.3%" }));

for (const [type, name] of [["five-hour-reset-timer", "5h Reset Timer"], ["weekly-reset-timer", "Weekly Reset Timer"]] as const) {
  test.concurrent(`Known bug: ${name} names every bar in the row but the line`, () =>
    edit(one(type, { metadata: { display: "slider-only" } }), async (editor) => {
      await press(editor, [...ROW, ["p", "━"]]);
      expectKnownBug(/▶ {2}(.*)/.exec(editor.screen())?.[1], { now: name, wanted: `${name} (line bar)` });
    }));
}

const usage = (type: string, name: string, label: string, bars: { long: string; cursor: string; line: string }): Scenario[] => [
  {
    feature: "p goes through the bars",
    start: one(type),
    steps: [...ROW, ["p", "(long bar, used)"], ["p", "(medium bar, used)"], ["p", "(short bar, used)"], ["p", "(short bar only, used)"], ["p", "(line bar, used)"], ["p", `▶  ${name} (used)`], ["p", "(long bar, used)"]],
    saved: one(type, { metadata: { display: "progress" } }),
    footer: [`${label}: ${bars.long}`],
  },
  {
    feature: "u shows what is left, t marks the time in the bar",
    start: one(type, { metadata: { display: "progress-short" } }),
    codex: soon,
    steps: [...ROW, ["u", "(medium bar, remaining)"], ["t", "(medium bar, remaining, time cursor)"]],
    saved: one(type, { metadata: { display: "progress-short", invert: "true", cursor: "true" } }),
    footer: [`${label}: ${bars.cursor}`],
  },
  {
    feature: "u shows what is left without a bar too",
    start: one(type),
    steps: [...ROW, ["u", `▶  ${name} (remaining)`], ["u", `▶  ${name} (used)`], ["u", `▶  ${name} (remaining)`]],
    saved: one(type, { metadata: { invert: "true" } }),
    footer: [`${label}: ${bars.line}`],
  },
];
check("5h Usage", usage("five-hour-usage", "5h Usage", "5h", { long: "[█████████████░░░░░░░░░░░░░░░░░░░] 42.0%", cursor: "[████████│░░░░░░░] 58.0%", line: "58.0%" }));
check("Weekly Usage", usage("weekly-usage", "Weekly Usage", "Weekly", { long: "[█████░░░░░░░░░░░░░░░░░░░░░░░░░░░] 17.0%", cursor: "[███████│█████░░░] 83.0%", line: "83.0%" }));

check("Context", [
  {
    feature: "Context Bar: p goes through the bars",
    start: one("context-bar"),
    steps: [...ROW, ["p", "(long bar)"], ["p", "(short bar)"], ["p", "(short bar only)"], ["p", "(line bar)"], ["p", "(medium bar)"], ["p", "(long bar)"], ["p", "(short bar)"], ["p", "(short bar only)"], ["p", "(line bar)"]],
    saved: one("context-bar", { metadata: { display: "line" } }),
    footer: ["Context: ━─────────────── 19k/258k (7%)"],
  },
  {
    feature: "Context %: u shows what is left, p as a bar",
    start: one("context-percentage"),
    steps: [...ROW, ["u", "▶  Context % (remaining)"], ["p", "(remaining, short bar)"], ["p", "(remaining, short bar only)"], ["p", "▶  Context % (remaining)"], ["p", "(remaining, short bar)"]],
    saved: one("context-percentage", { metadata: { inverse: "true", display: "slider" } }),
    footer: ["Ctx Left: ▓▓▓▓▓▓▓▓▓▓ 97.0%"],
  },
  {
    feature: "Context % (usable): u shows what is left, p as a bar",
    start: one("context-percentage-usable"),
    steps: [...ROW, ["u", "▶  Context % (usable) (remaining)"], ["p", "(remaining, short bar)"], ["p", "(remaining, short bar only)"], ["p", "▶  Context % (usable) (remaining)"], ["p", "(remaining, short bar)"]],
    saved: one("context-percentage-usable", { metadata: { inverse: "true", display: "slider" } }),
    footer: ["Ctx(u) Left: ▓▓▓▓▓▓▓▓▓░ 90.7%"],
  },
]);

const separated = (types: readonly string[], more: object = {}): object[] => types.flatMap((type, i) => (i ? [bar({ id: `bar${i}` }), widget(type, more)] : [widget(type, more)]));
/** Opens the hide list of the selected widget, ticks its only entry and goes on to the next widget. */
const hide = (name: string, state: string, when: string): Step[] => [["h", `[ ] ${when}`], [" ", `[x] ${when}`], [ENTER, `▶  ${name} (hide: ${state})`]];

check("Numbers", [
  {
    feature: ". goes through precise, compact and whole",
    start: { lines: [separated(["context-window", "tokens-input", "cache-hit-rate"])] },
    codex: (snapshot) => { snapshot.thread.usage.total.total_input_tokens = 24000; },
    steps: [
      ...ROW,
      [".", "▶  Context Window (compact)"], [".", "▶  Context Window (whole)"],
      [DOWN, "▶  Separator (|)"], [DOWN, "▶  Tokens Input"], [".", "▶  Tokens Input (compact)"],
      [DOWN, "▶  Separator (|)"], [DOWN, "▶  Cache Hit Rate"], [".", "▶  Cache Hit Rate (compact)"], [".", "▶  Cache Hit Rate (whole)"], [".", /▶  Cache Hit Rate$/m],
    ],
    saved: {
      lines: [[
        widget("context-window", { numberFormat: { style: "whole" } }), bar({ id: "bar1" }),
        widget("tokens-input", { numberFormat: { style: "compact" } }), bar({ id: "bar2" }),
        widget("cache-hit-rate"),
      ]],
    },
    footer: ["Win: 258k | In: 24k | Cache Hit: 50.0%"],
  },
  {
    feature: "h hides a count of zero",
    start: { lines: [[widget("tokens-input"), widget("tokens-output"), widget("tokens-cached"), widget("tokens-total"), widget("cache-hit-rate"), text("end")]] },
    codex: (snapshot) => {
      snapshot.thread.usage.total = { total_input_tokens: 0, cache_read_input_tokens: 0, cache_write_input_tokens: 0, other_input_tokens: 0, output_tokens: 0 };
    },
    steps: [
      ...ROW,
      ...hide("Tokens Input", "zero", "when value is zero"), [DOWN, "▶  Tokens Output"],
      ...hide("Tokens Output", "zero", "when value is zero"), [DOWN, "▶  Tokens Cached"],
      ...hide("Tokens Cached", "zero", "when value is zero"), [DOWN, "▶  Tokens Total"],
      ...hide("Tokens Total", "zero", "when value is zero"), [DOWN, "▶  Cache Hit Rate"],
      ...hide("Cache Hit Rate", "zero", "when value is zero"),
    ],
    saved: { lines: [[...["tokens-input", "tokens-output", "tokens-cached", "tokens-total", "cache-hit-rate"].map((type) => widget(type, { metadata: { hide: "zero" } })), text("end")]] },
    footer: ["end"],
  },
  {
    // Codex sends the session's tokens only, so the footer is the same with both.
    feature: "Cache Hit Rate: t takes the turn or the session",
    start: one("cache-hit-rate"),
    steps: [...ROW, ["t", "▶  Cache Hit Rate (session)"], ["t", /▶  Cache Hit Rate$/m], ["t", "▶  Cache Hit Rate (session)"]],
    saved: one("cache-hit-rate", { metadata: { cacheScopeSession: "true" } }),
    footer: ["Cache Hit: 64.5%"],
  },
  {
    feature: "Session Clock: h hides it in the first minute",
    start: { lines: [[widget("session-clock"), text("end")]] },
    steps: [...ROW, ...hide("Session Clock", "zero", "when under 1 minute")],
    saved: { lines: [[widget("session-clock", { metadata: { hide: "zero" } }), text("end")]] },
    footer: ["end"],
  },
]);

const SPEEDS = ["input-speed", "output-speed", "total-speed"];
const windowOf = (name: string): Step[] => [
  ["w", "Enter window in seconds (0-3600): 0"],
  [BACKSPACE, /\(0-3600\): *$/m],
  ...typing("(0-3600): ", "600"),
  [ENTER, `▶  ${name} (600s window)`],
];
check("Speeds", [
  {
    feature: "w takes the average of a window, idle time included",
    start: { lines: [separated(SPEEDS)] },
    codex: halfIdle(),
    steps: [
      ...ROW, ...windowOf("Input Speed"),
      [DOWN, "▶  Separator (|)"], [DOWN, "▶  Output Speed"], ...windowOf("Output Speed"),
      [DOWN, "▶  Separator (|)"], [DOWN, "▶  Total Speed"], ...windowOf("Total Speed"),
    ],
    saved: { lines: [separated(SPEEDS, { metadata: { windowSeconds: "600" } })] },
    footer: ["In: 2.0k t/s | Out: 1.0k t/s | Total: 3.0k t/s"],
  },
  {
    feature: "h hides them until there is a speed",
    start: { lines: [[...SPEEDS.map((type) => widget(type)), text("end")]] },
    steps: [
      ...ROW,
      ...hide("Input Speed (session avg)", "no-data", "when there is no speed data (—)"), [DOWN, "▶  Output Speed"],
      ...hide("Output Speed (session avg)", "no-data", "when there is no speed data (—)"), [DOWN, "▶  Total Speed"],
      ...hide("Total Speed (session avg)", "no-data", "when there is no speed data (—)"),
    ],
    saved: { lines: [[...SPEEDS.map((type) => widget(type, { metadata: { hide: "no-data" } })), text("end")]] },
    footer: ["end"],
  },
]);

/** Every widget, by the name the picker gives it, and the keys the row editor offers for it. */
const OFFERED: readonly (readonly [type: string, row: string, keys: string])[] = [
  ["model", "Model", "(e)dit label…"],
  ["thinking-effort", "Thinking Effort", "(b)rackets, (c)olors, (e)dit label…"],
  ["git-branch", "Git Branch", "(f)ish style, (w)idth, (g)lyph, (h)ide…"],
  ["git-changes", "Git Changes", "(g)lyph, (h)ide…"],
  ["git-review", "Git PR/MR", "(e)dit label…"],
  ["git-root-dir", "Git Root Dir", "IDE (l)ink, (w)idth, (h)ide…"],
  ["context-bar", "Context Bar", "(p)rogress toggle, (.) precision"],
  ["context-length", "Context Length", "(.) precision, (e)dit label…"],
  ["context-window", "Context Window", "(.) precision, (e)dit label…"],
  ["context-percentage", "Context %", "(u)sed/remaining, (p)rogress toggle, (.) precision, (e)dit label…"],
  ["context-percentage-usable", "Context % (usable)", "(u)sed/remaining, (p)rogress toggle, (.) precision, (e)dit label…"],
  ["tokens-input", "Tokens Input", "(.) precision, (h)ide…, (e)dit label…"],
  ["tokens-output", "Tokens Output", "(.) precision, (h)ide…, (e)dit label…"],
  ["tokens-cached", "Tokens Cached", "(.) precision, (h)ide…, (e)dit label…"],
  ["tokens-total", "Tokens Total", "(.) precision, (h)ide…, (e)dit label…"],
  ["cache-hit-rate", "Cache Hit Rate", "(t)urn/session, (.) precision, (h)ide…, (e)dit label…"],
  ["input-speed", "Input Speed", "(w)indow, (.) precision, (h)ide…, (e)dit label…"],
  ["output-speed", "Output Speed", "(w)indow, (.) precision, (h)ide…, (e)dit label…"],
  ["total-speed", "Total Speed", "(w)indow, (.) precision, (h)ide…, (e)dit label…"],
  ["five-hour-usage", "5h Usage", "(p)rogress toggle, (u) show remaining, (.) precision, (h)ide…"],
  ["five-hour-reset-timer", "5h Reset Timer", "(p)rogress toggle, (s)hort time, (t)imestamp, (o)nly hours, (.) precision, (h)ide…"],
  ["weekly-usage", "Weekly Usage", "(p)rogress toggle, (u) show remaining, (.) precision, (h)ide…"],
  ["weekly-reset-timer", "Weekly Reset Timer", "(p)rogress toggle, (s)hort time, (t)imestamp, (o)nly hours, (.) precision, (h)ide…"],
  ["session-clock", "Session Clock", "(h)ide…, (e)dit label…"],
  ["session-name", "Session Name", "(e)dit label…"],
  ["claude-session-id", "Codex Session ID", "(e)dit label…"],
  ["codex-session-id", "Codex Session ID", "(e)dit label…"],
  ["version", "Version", "(e)dit label…"],
  ["current-working-dir", "Current Working Dir", "(h)ome ~, (s)egments, (f)ish style, (l)ink mode, (g)lyph, (e)dit label…"],
  ["sandbox-status", "Sandbox Status", "(f)ormat, (n)erd font"],
  ["terminal-width", "Terminal Width", "(e)dit label…"],
  ["free-memory", "Memory Usage", "(.) precision, (e)dit label…"],
  ["custom-text", "Custom Text", "(e)dit text, (h)ide…"],
  ["custom-symbol", "Custom Symbol", "(e)dit symbol, (h)ide…"],
  ["custom-command", "Custom Command", "(e)dit cmd, (w)idth, re(f)resh, (p)reserve colors"],
];
const literally = (words: string): string => words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

test.concurrent("Every widget is in the picker, under its name", () =>
  edit({ lines: [[]] }, async (editor) => {
    await press(editor, [...ROW, ["a", "Search across all widget categories."]]);
    const categories = ["All", "Layout", "Core", "Git", "Context", "Tokens", "Cache", "Token Speed", "Usage", "Session", "Environment", "Custom"];
    for (const [i, category] of categories.entries()) expect(editor.screen()).toMatch(new RegExp(`^(▶| ) *${i + 1}\\. ${category}$`, "m"));
    await press(editor, [[ENTER, "Enter to add"]]);
    const names = ["Separator", "Flex Separator", ...OFFERED.map(([, name]) => name)];
    for (const [i, name] of names.entries()) expect(editor.screen()).toMatch(new RegExp(`^(▶| ) *${i + 1}\\. ${literally(name)}$`, "m"));
    expect(editor.screen()).not.toContain(` ${names.length + 1}. `);
  }));

test.concurrent("Every widget offers its keys", () =>
  edit({ lines: [OFFERED.map(([type]) => widget(type))] }, async (editor) => {
    await press(editor, ROW);
    for (const [i, [, name, keys]] of OFFERED.entries()) {
      if (i > 0) await editor.press(DOWN, new RegExp(`\\n\\n( {3}.*\\n){${i}}▶`));
      expect(editor.screen()).toContain(`▶  ${name}`);
      expect(editor.screen()).toContain(`(c)lear, Escape back, ${keys}\n`);
    }
  }));
