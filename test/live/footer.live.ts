/**
 * Our footer in a stock Codex. `CODEX_VERSION` (or `CODEX_BIN`) picks it. Run with
 * `bun run test:live`, which builds the bundle first.
 */
import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHome, isUnderTest, runCodex, stockCodex, type Home, type RunResult, type Step, type View } from "./harness";
import { colorProblems, footerCells, footerLines, textOf, textProblem } from "./footer-screen";
import type { UiNode } from "../../src/native/tree";
import { addProvider, comparisonProvider, git, GRADIENT, layout, NORD, separated, widgets, writeSettings, type Provider } from "./footer-setup";

// Only this live test chooses the executable. The installed CLI has no backend switch.
const rust = process.env.CX_TEST_PROVIDER === "rust";
if (rust) delete process.env.CODEX_BIN;
const register = (home: Home) => rust ? comparisonProvider(home, "Rust", true) : addProvider(home);
const VERSION = process.env.CODEX_VERSION ?? "latest";
const codex = await stockCodex(VERSION);
const probe = createHome();
const version = Bun.spawnSync([codex, "--version"], { cwd: probe.project, env: probe.env }).stdout.toString().trim().replace("codex-cli ", "");
await probe.remove();
const TIMEOUT = 90_000;
// Codex spells the model's display name `GPT-5.6-Terra` before 0.180.0 and with a space since.
const MODEL = "Terra";

const MESSAGE: readonly Step[] = [
  { send: "hello there" },
  // Enter read together with the text is taken as part of a paste. A busy Codex reads late, so the
  // text has to be on the screen before the pause starts.
  { waitFor: "› hello there" },
  { pause: 400 },
  { send: "\r" },
  { waitFor: "Mock reply 1" },
  { waitGone: "esc to interrupt" },
];

/** The tree each provider's screen last matched. */
const shown = new WeakMap<Provider, UiNode>();

/**
 * Until the provider's latest tree has all of `parts` and the screen shows that tree. The parts are
 * looked for in the tree, as the screen may have cut them off.
 */
const shows = (provider: Provider, columns: number, ...parts: readonly string[]): Step => ({
  label: `the footer with ${parts.join(", ")}`,
  waitUntil: (screen) => {
    const tree = provider.tree();
    if (tree === undefined) return false;
    const text = textOf(tree);
    const met = parts.every((part) => text.includes(part)) && textProblem(screen, tree, columns) === undefined;
    // The tree that goes with this screen; the provider may have answered again by the end of the run.
    if (met) shown.set(provider, tree);
    return met;
  },
});

interface Case {
  readonly home: Home;
  readonly provider: Provider;
}

interface Options {
  /** The footer's settings; without them the provider draws the default layout. */
  readonly settings?: object;
  readonly columns?: number;
  readonly daemon?: boolean;
  readonly args?: readonly string[];
  readonly steps: (at: Case) => readonly Step[];
}

/** Asked of `ps` directly, so a harness that only claims to clean up does not pass. */
function mentioning(text: string): string[] {
  const out = Bun.spawnSync(["ps", "-A", "-ww", "-o", "args="]).stdout.toString();
  return out.split("\n").filter((line) => line.includes(text));
}

async function withHome(options: { readonly short?: boolean }, body: (home: Home) => Promise<void>): Promise<void> {
  const home = createHome(options);
  try {
    await body(home);
  } finally {
    await home.remove();
  }
}

/** One run in `home`, which met every step, ran our provider and left nothing behind. */
async function run(home: Home, options: Options): Promise<RunResult & { readonly provider: Provider }> {
  if (options.settings) writeSettings(home, options.settings);
  const provider = register(home);
  const result = await runCodex({
    codex, home, daemon: options.daemon, args: options.args,
    columns: options.columns ?? 100, rows: 30,
    config: provider.config,
    steps: options.steps({ home, provider }),
  });
  expect(result.failed && `${result.failed}\n${textProblem(result.screen, provider.tree(), options.columns ?? 100)}\n${result.screen}`).toBeUndefined();
  expect(result.processes.some(isUnderTest(codex))).toBe(true);
  expect(result.processes.some((p) => rust ? p.startsWith(provider.script) : p.includes(`${provider.script} provider`))).toBe(true);
  expect(result.leftovers).toEqual([]);
  expect(mentioning(home.root)).toEqual([]);
  return { ...result, provider };
}

/** The screen holds the tree line for line and cell for cell. */
function expectFooter(screen: string, view: View, provider: Provider, columns: number): void {
  const tree = shown.get(provider)!;
  expect(textProblem(screen, tree, columns)).toBeUndefined();
  expect(colorProblems(view, screen, tree, columns)).toEqual([]);
}

// Every widget of each layout with the text the mock's fixed numbers give it, so that a value Codex
// stops sending does not just leave both the tree and the screen.
const GIT = [MODEL, "⎇ main", "(+0,-0)"];
const USAGE = ["5h: 42.0%", "Weekly: 17.0%", "Session: Mock title"];
const CONTEXT = ["Context: [█░░░░░░░░░░░░░░░] 19k/258k (7%)", "Total: 19.3k"];
const DEFAULT_PARTS = [...GIT, "Weekly Reset: ", "Context: [█░░░░░░░░░░░░░░░] 19k/258k (7%)", "Weekly: 17.0%", `v${version}`];
const THEME = ["#88c0d0", "#4c566a", "#5e81ac", "#b48ead", "#a3be8c"];

const LAYOUTS = [
  { name: "the default layout", settings: undefined, parts: DEFAULT_PARTS, rows: 3 },
  { name: "three rows of Nord Powerline", settings: NORD, parts: [...GIT, ...CONTEXT, ...USAGE, "Thinking: high", "Cache Hit: 64.5%", `v${version}`], rows: 3 },
  { name: "a full-line gradient", settings: GRADIENT, parts: [...GIT, ...CONTEXT, ...USAGE, "a full line of text under one gradient, from red to blue", `v${version}`], rows: 3 },
];

function expectNord(view: View, screen: string, columns: number): void {
  const backgrounds = new Set(footerCells(view, screen).flat().map((cell) => cell.bg));
  // Cut rows lose their last blocks, so only the wide screen holds the whole theme.
  for (const color of columns === 200 ? THEME : THEME.slice(0, 1)) expect(backgrounds).toContain(color);
}

/** Each row runs from red to blue, through many colours between. */
function expectGradient(view: View, screen: string): void {
  for (const row of footerCells(view, screen)) {
    const colors = row.filter((cell) => cell.char.trim() !== "" && cell.fg?.startsWith("#")).map((cell) => cell.fg!);
    const reds = colors.map((color) => Number.parseInt(color.slice(1, 3), 16));
    expect(colors[0]).toBe("#ff0000");
    expect(reds).toEqual([...reds].sort((a, b) => b - a));
    expect(new Set(colors).size).toBeGreaterThan(10);
  }
}

describe(`cxstatusline ${rust ? "Rust" : "Node"} in stock Codex ${version}`, () => {
  for (const { name, settings, parts, rows } of LAYOUTS) {
    for (const columns of [50, 100, 200]) {
      test.concurrent(`draws ${name} at ${columns} columns`, () => withHome({}, async (home) => {
        const result = await run(home, {
          settings, columns,
          steps: ({ provider }) => [shows(provider, columns, MODEL), ...MESSAGE, shows(provider, columns, ...parts)],
        });
        expect(footerLines(result.screen)).toHaveLength(rows);
        expectFooter(result.screen, result.view, result.provider, columns);
        if (settings === NORD) expectNord(result.view, result.screen, columns);
        if (settings === GRADIENT && columns === 200) expectGradient(result.view, result.screen);
      }), TIMEOUT);
    }
  }

  test.concurrent("measures the terminal for full-until-compact", () => withHome({}, async (home) => {
    const settings = layout([[...widgets("model"), { type: "flex-separator" }, ...widgets("terminal-width")]], { flexMode: "full-until-compact" });
    const result = await run(home, {
      settings, columns: 80,
      steps: ({ provider }) => [shows(provider, 80, "Term: 80")],
    });
    expectFooter(result.screen, result.view, result.provider, 80);
  }), TIMEOUT);

  test.concurrent("works under the background server, where it has no terminal of its own", () => withHome({ short: true }, async (home) => {
    const settings = layout([separated(...widgets("model", "git-branch", "terminal-width"))]);
    const result = await run(home, {
      settings, daemon: true,
      steps: ({ provider }) => [shows(provider, 100, MODEL), ...MESSAGE, shows(provider, 100, MODEL, "main", "Term: 100")],
    });
    expect(result.processes.some((p) => p.includes("app-server --listen"))).toBe(true);
    expectFooter(result.screen, result.view, result.provider, 100);
  }), TIMEOUT);

  test.concurrent("draws the footer of a resumed conversation", () => withHome({}, async (home) => {
    const settings = layout([separated(...widgets("model", "session-name", "tokens-total"))]);
    const steps = ({ provider }: Case): Step[] => [shows(provider, 100, MODEL, "Mock title", "19.3k")];
    await run(home, { settings, steps: (at) => [shows(at.provider, 100, MODEL), ...MESSAGE, ...steps(at)] });
    const resumed = await run(home, { settings, args: ["resume", "--last"], steps: (at) => [{ waitFor: "Mock reply 1" }, ...steps(at)] });
    expect(resumed.requests.filter((r) => r.path.endsWith("/responses"))).toEqual([]);
    expectFooter(resumed.screen, resumed.view, resumed.provider, 100);
  }), TIMEOUT);

  test.concurrent("tells the model nothing about itself", () => withHome({}, async (home) => {
    const result = await run(home, {
      steps: ({ provider }) => [shows(provider, 100, MODEL), ...MESSAGE, shows(provider, 100, ...DEFAULT_PARTS)],
    });
    // Or the case would prove nothing.
    for (const path of [home.root, home.project, result.provider.script]) expect(path).not.toContain("cxstatusline");
    const turns = result.requests.filter((r) => !r.title && r.path.endsWith("/responses"));
    expect(turns.length).toBeGreaterThan(0);
    expect(JSON.stringify(result.requests).toLowerCase()).not.toContain("cxstatusline");
  }), TIMEOUT);

  test.concurrent("shows the project's Git values, follows a commit and edits, and runs a custom command", () => withHome({}, async (home) => {
    const file = join(home.project, "notes.txt");
    writeFileSync(file, "one\ntwo\n");
    git(home, "add", "notes.txt");
    git(home, "commit", "-q", "-m", "notes");
    writeFileSync(file, "one\nthree\nfour\n");
    const command = { type: "custom-command", commandPath: "echo cmd-$((6*7))" };
    const settings = layout([separated(...widgets("git-branch", "git-changes"), command)]);
    const result = await run(home, {
      settings,
      steps: ({ provider }) => [
        { ...shows(provider, 100, "main", "(+2,-1)", "cmd-42"), timeoutMs: 15_000 },
        { run: () => git(home, "commit", "-q", "-a", "-m", "more") },
        shows(provider, 100, "main", "(+0,-0)"),
        { run: () => writeFileSync(file, "one\nthree\nfour\nfive\n") },
        shows(provider, 100, "(+1,-0)"),
        { run: () => git(home, "switch", "-q", "-c", "topic") },
        shows(provider, 100, "topic", "(+1,-0)", "cmd-42"),
      ],
    });
    expectFooter(result.screen, result.view, result.provider, 100);
  }), TIMEOUT);

  test.concurrent("follows an edit of settings.json while Codex runs", () => withHome({}, async (home) => {
    const text = (customText: string) => layout([[{ type: "custom-text", customText }]]);
    const result = await run(home, {
      settings: text("before the edit"),
      steps: ({ provider }) => [
        shows(provider, 100, "before the edit"),
        { run: () => writeSettings(home, text("after the edit")) },
        { ...shows(provider, 100, "after the edit"), timeoutMs: 5000 },
      ],
    });
    expectFooter(result.screen, result.view, result.provider, 100);
  }), TIMEOUT);

  test.concurrent("keeps its layout while a custom command takes too long", () => withHome({}, async (home) => {
    // A length no other run sleeps for, so that its process can be looked for.
    const sleep = `sleep 30.${process.pid}`;
    const command = { type: "custom-command", commandPath: `${sleep}; echo late` };
    const settings = layout([separated(...widgets("model"), command, ...widgets("tokens-total", "version"))]);
    const result = await run(home, {
      settings,
      steps: ({ provider }) => [
        // Codex's header: it does not wait for the footer, so what follows is the footer's own time.
        { waitFor: "OpenAI Codex" },
        // Well under the ten seconds a command is given: a provider that waits for it is too late.
        { ...shows(provider, 100, MODEL, `v${version}`), timeoutMs: 5000 },
        { shot: "waiting" },
        ...MESSAGE,
        { ...shows(provider, 100, "Total: 19.3k"), timeoutMs: 5000 },
        { shot: "answered" },
        { ...shows(provider, 100, MODEL, "[Timeout]", `v${version}`), timeoutMs: 20_000 },
      ],
    });
    expect(footerLines(result.shots.waiting!)).toHaveLength(1);
    expect(result.shots.waiting).not.toContain("[Timeout]");
    expect(result.shots.answered).not.toContain("[Timeout]");
    expectFooter(result.screen, result.view, result.provider, 100);
    expect(result.screen).not.toContain("late");
    expect(mentioning(sleep)).toEqual([]);
  }), TIMEOUT);

  // Not through `run`: the harness kills what is left, which would hide what outlives Codex.
  test.concurrent("leaves nothing running when Codex quits during a command", () => withHome({}, async (home) => {
    const sleep = `sleep 31.${process.pid}`;
    writeSettings(home, layout([[...widgets("model"), { type: "custom-command", commandPath: `${sleep}; echo late` }]]));
    const provider = register(home);
    const running = (): string[] => [...mentioning(rust ? provider.script : `${provider.script} provider`), ...mentioning(sleep)];
    let before: string[] = [];
    let after: string[] = [];
    const result = await runCodex({
      codex, home, columns: 100, rows: 30,
      config: provider.config,
      steps: [
        shows(provider, 100, MODEL),
        { waitUntil: () => mentioning(sleep).length > 0, label: "the command running" },
        { run: () => void (before = running()) },
        { send: "/quit" },
        { waitFor: "› /quit" },
        { pause: 400 },
        { send: "\r" },
        { pause: 2000 },
        { run: () => void (after = running()) },
      ],
    });
    expect(result.failed && `${result.failed}\n${result.screen}`).toBeUndefined();
    expect(before.length).toBeGreaterThan(1);
    expect(after).toEqual([]);
  }), TIMEOUT);
});
