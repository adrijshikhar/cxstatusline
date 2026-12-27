import * as childProcess from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { BackgroundSource, RenderContext } from "../../src/types/RenderContext";
import { DEFAULT_SETTINGS } from "../../src/types/Settings";
import type { WidgetItem, WidgetType } from "../../src/types/Widget";
import { clearGitCache } from "../../src/utils/git";
import { WIDGET_MANIFEST } from "../../src/utils/widget-manifest";
import { tmpEnv } from "../helpers";

type CommandAnswer = ReturnType<BackgroundSource["command"]>;

interface Answers {
  /** Keyed by the space-joined git arguments; an absent key is pending. */
  git?: Record<string, string | null>;
  changes?: { additions: number; deletions: number } | null;
  command?: CommandAnswer;
}

function fakeSource(answers: Answers = {}) {
  const commands: { input: string; cwd: string | undefined }[] = [];
  const source: BackgroundSource = {
    git: (args) => answers.git?.[args.join(" ")],
    changes: () => answers.changes,
    command: (_item, input, cwd) => {
      commands.push({ input, cwd });
      return answers.command;
    },
  };
  return { source, commands };
}

const SYMBOLIC_REF = "symbolic-ref HEAD";
const SHORT_SHA = "rev-parse --short HEAD";
const NO_REPOSITORY = { git: { [SYMBOLIC_REF]: null, [SHORT_SHA]: null }, changes: null };

let root: string;
let repo: string;
let savedEnv: NodeJS.ProcessEnv;

beforeEach(() => {
  const made = tmpEnv();
  root = made.root;
  repo = join(root, "repo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  writeFileSync(join(repo, ".git", "HEAD"), "ref: refs/heads/main\n");
  savedEnv = { ...process.env };
  process.env.HOME = root;
  process.env.XDG_CACHE_HOME = made.env.XDG_CACHE_HOME;
  clearGitCache();
});

afterEach(() => {
  for (const key of ["HOME", "XDG_CACHE_HOME", "PATH"]) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  clearGitCache();
  rmSync(root, { recursive: true, force: true });
});

function contextFor(source: BackgroundSource, overrides: Partial<RenderContext> = {}): RenderContext {
  return {
    data: { payload_version: 1, session: { cwd: repo } },
    now: new Date(0),
    terminalWidth: 100,
    isPreview: false,
    background: source,
    ...overrides,
  };
}

function render(type: WidgetType, context: RenderContext, item: Partial<WidgetItem> = {}): string | null {
  const entry = WIDGET_MANIFEST.find((candidate) => candidate.type === type)!;
  return entry.create().render({ id: type, type, ...item }, context, DEFAULT_SETTINGS);
}

describe("Git widgets with a background source", () => {
  it("Git Branch shows the background branch", () => {
    const { source } = fakeSource({ git: { [SYMBOLIC_REF]: "refs/heads/feature/x" } });
    expect(render("git-branch", contextFor(source))).toBe("⎇ feature/x");
  });

  it("Git Branch shows the background commit on a detached HEAD", () => {
    const { source } = fakeSource({ git: { [SYMBOLIC_REF]: null, [SHORT_SHA]: "abc1234" } });
    expect(render("git-branch", contextFor(source))).toBe("⎇ (abc1234)");
  });

  it("Git Changes shows the background counts", () => {
    const { source } = fakeSource({ changes: { additions: 3, deletions: 1 } });
    expect(render("git-changes", contextFor(source))).toBe("(+3,-1)");
  });

  it("Git Branch and Git Changes render null while pending", () => {
    const { source } = fakeSource();
    expect(render("git-branch", contextFor(source))).toBeNull();
    expect(render("git-changes", contextFor(source))).toBeNull();
  });

  it("Git Branch renders null while the branch is pending, even with a commit at hand", () => {
    const { source } = fakeSource({ git: { [SHORT_SHA]: "abc1234" } });
    expect(render("git-branch", contextFor(source))).toBeNull();
  });

  it("Git Branch renders null while a detached HEAD's commit is pending", () => {
    const { source } = fakeSource({ git: { [SYMBOLIC_REF]: null } });
    expect(render("git-branch", contextFor(source))).toBeNull();
  });

  it("Git Branch shows its usual text when the background says there is no repository", () => {
    const { source } = fakeSource(NO_REPOSITORY);
    expect(render("git-branch", contextFor(source))).toBe("⎇ no git");
    expect(render("git-changes", contextFor(source))).toBe("(no git)");
  });

  it("another widget's pending value does not blank a known answer", () => {
    const { source } = fakeSource(NO_REPOSITORY);
    const context = contextFor(source);
    expect(render("custom-command", context, { commandPath: "date" })).toBe("[Loading]");
    expect(render("git-branch", context)).toBe("⎇ no git");
    expect(render("git-changes", context)).toBe("(no git)");
  });

  it("Git Changes never shows the payload's counts, which count something else", () => {
    const data = { payload_version: 1 as const, git: { changes: { additions: 7, deletions: 2 } }, session: { cwd: repo } };
    const show = (answers: Answers) =>
      render("git-changes", contextFor(fakeSource(answers).source, { data, liveGit: true }));
    expect(show({})).toBeNull();
    expect(show({ changes: null })).toBe("(no git)");
  });

  it("a detached HEAD in a folder that has .jj does not run jj", () => {
    mkdirSync(join(repo, ".jj"));
    const nested = join(repo, "src");
    mkdirSync(nested);
    const { source } = fakeSource({ git: { [SYMBOLIC_REF]: null, [SHORT_SHA]: "abc1234" } });
    const data = { payload_version: 1 as const, session: { cwd: nested } };
    const spy = spyOn(childProcess, "execFileSync");
    try {
      expect(render("git-branch", contextFor(source, { data }))).toBe("⎇ no git");
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});

describe("Custom Command with a background source", () => {
  const command = { commandPath: "date" };
  const done: CommandAnswer = { status: 0, signal: null, stdout: "ok\nsecond\n", timedOut: false };

  it("shows [Loading] while pending, then the result", () => {
    expect(render("custom-command", contextFor(fakeSource().source), command)).toBe("[Loading]");
    expect(render("custom-command", contextFor(fakeSource({ command: done }).source), command)).toBe("ok");
  });

  it("shows [Timeout] when the run timed out", () => {
    const killed: CommandAnswer = { status: null, signal: "SIGKILL", stdout: "", timedOut: true };
    expect(render("custom-command", contextFor(fakeSource({ command: killed }).source), command)).toBe("[Timeout]");
  });

  it("passes the payload JSON as input, with terminal_width only when there is a width", () => {
    const { source, commands } = fakeSource({ command: done });
    const data = { payload_version: 1 as const, session: { cwd: repo } };
    render("custom-command", contextFor(source), command);
    render("custom-command", contextFor(source, { terminalWidth: null }), command);
    expect(commands.map((call) => JSON.parse(call.input))).toEqual([{ ...data, terminal_width: 100 }, data]);
    expect(commands.map((call) => call.cwd)).toEqual([repo, repo]);
  });

  it("does not use the refresh cache", () => {
    const commandCacheDir = join(root, "command-cache");
    mkdirSync(commandCacheDir);
    const context = contextFor(fakeSource({ command: done }).source, { commandCacheDir });
    expect(render("custom-command", context, { ...command, refreshMs: 5_000 })).toBe("ok");
    expect(readdirSync(commandCacheDir)).toEqual([]);
  });
});

describe("programs in the background", () => {
  const STUBS = ["git", "gh", "ps", "stty", "tput", "vm_stat", "lsof", "jj", "sh"];

  function stubPrograms(): string {
    const bin = join(root, "stubs");
    const log = join(root, "programs.log");
    mkdirSync(bin);
    for (const name of STUBS) {
      writeFileSync(join(bin, name), `#!/bin/sh\necho ${name} >> "${log}"\n`);
      chmodSync(join(bin, name), 0o755);
    }
    process.env.PATH = `${bin}${delimiter}${process.env.PATH ?? ""}`;
    return log;
  }

  it("Terminal Width renders null without a width and does not measure", () => {
    const log = stubPrograms();
    const columns = process.env.COLUMNS;
    delete process.env.COLUMNS;
    try {
      expect(render("terminal-width", contextFor(fakeSource().source, { terminalWidth: null }))).toBeNull();
      expect(existsSync(log)).toBe(false);
    } finally {
      if (columns !== undefined) process.env.COLUMNS = columns;
    }
  });

  it("no widget starts a program", () => {
    const log = stubPrograms();
    // Looked up as src/utils/jj.ts does it, with no env of its own, so a stub
    // that PATH cannot reach fails here instead of passing the test below.
    childProcess.execFileSync("jj", []);
    expect(readFileSync(log, "utf-8")).toBe("jj\n");
    rmSync(log);

    const columns = process.env.COLUMNS;
    delete process.env.COLUMNS;
    mkdirSync(join(repo, ".jj"));
    try {
      for (const answers of [{}, NO_REPOSITORY]) {
        const context = contextFor(fakeSource(answers).source, { terminalWidth: null, liveGit: true });
        for (const { type } of WIDGET_MANIFEST) {
          render(type, context, { commandPath: "gh pr view" });
        }
      }
      expect(existsSync(log) ? readFileSync(log, "utf-8") : "").toBe("");
    } finally {
      if (columns !== undefined) process.env.COLUMNS = columns;
    }
  });
});
