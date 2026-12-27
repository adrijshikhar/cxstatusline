import { beforeEach, describe, expect, it, spyOn } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { FactReader, ReadFacts, ReadRequest } from "../../src/native/facts";
import { Footer } from "../../src/native/footer";
import { toTree, type UiNode } from "../../src/native/tree";
import { resolvePaths } from "../../src/paths";
import { CURRENT_VERSION, DEFAULT_SETTINGS, type Settings } from "../../src/types/Settings";
import { getVisibleWidth } from "../../src/utils/ansi";
import { renderStatusLines } from "../../src/utils/renderer";
import type { WidgetItem, WidgetType } from "../../src/types/Widget";
import { resetSpeedTrackerMemoryCache } from "../../src/utils/speed-tracker";
import { WIDGET_MANIFEST } from "../../src/utils/widget-manifest";
import { ModelWidget } from "../../src/widgets";
import { tmpEnv } from "../helpers";

const FIXTURE = readFileSync(join(import.meta.dir, "..", "fixtures", "codex-snapshot-0.180.0.json"), "utf8");
const START = new Date("2026-12-27T06:00:00.000Z");
const FAILED = toTree(["cxstatusline: footer failed, run cxstatusline doctor"]);

const snapshot = (thread: Record<string, unknown> = {}): any => {
  const value = JSON.parse(FIXTURE);
  return { ...value, thread: { ...value.thread, ...thread } };
};

/** What the FactReader would know, without any program. */
function knownFacts(): ReadFacts {
  return {
    source: {
      git: (args) => (args[0] === "symbolic-ref" ? "refs/heads/feat/footer" : null),
      changes: () => ({ additions: 5, deletions: 2 }),
      command: () => ({ status: 0, signal: null, stdout: "from-command\n", timedOut: false }),
    },
    local: {
      hostname: "box",
      startedAt: "2026-12-27T04:30:00.000Z",
      projectRoot: "/work/my-repo",
      branch: "feat/footer",
      pr: 7,
      // The committed changes are for custom commands: the widget must never show them.
      changes: { additions: 900, deletions: 800 },
    },
    memory: { used: 4 * 1024 ** 3, total: 16 * 1024 ** 3 },
    width: 500,
  };
}

function footer(
  settings: () => Settings = () => DEFAULT_SETTINGS,
  read: FactReader["read"] = () => knownFacts(),
  onError?: (error: unknown) => void,
) {
  const clock = { now: START };
  const paths = resolvePaths(tmpEnv().env);
  const subject = new Footer({ settings, facts: { read }, paths, now: () => clock.now, ...(onError ? { onError } : {}) });
  return { subject, clock, paths };
}

function textOf(node: UiNode): string {
  if (typeof node === "string") return node;
  // A flex separator divides two widgets as a plain one does.
  if (node.type === "spacer") return " | ";
  return (node.children ?? []).map(textOf).join("");
}

/** The text of each row of the footer. */
const rows = (tree: UiNode): string[] => (tree as Exclude<UiNode, string>).children!.map(textOf);

const layout = (...lines: WidgetItem[][]): Settings => ({ ...DEFAULT_SETTINGS, version: CURRENT_VERSION, lines });

/** What each widget shows for the fixture, the facts above and 10 seconds of 2,000 input and 500 output tokens. */
const EXPECTED: Record<WidgetType, string> = {
  // Layout only: checked through the split rows and the spacer node.
  "separator": "|",
  "flex-separator": "spacer",
  "model": "Model: GPT-5.6 Terra",
  "thinking-effort": "Thinking: high",
  "git-branch": "⎇ feat/footer",
  "git-changes": "(+5,-2)",
  "git-review": "PR #7",
  "git-root-dir": "my-repo",
  "context-bar": "Context: [█░░░░░░░░░░░░░░░] 19k/258k (7%)",
  "context-length": "Ctx: 19.3k",
  "context-window": "Win: 258.4k",
  "context-percentage": "Ctx Used: 3.0%",
  "context-percentage-usable": "Ctx(u) Used: 9.3%",
  "tokens-input": "In: 20.6k",
  "tokens-output": "Out: 1.2k",
  "tokens-cached": "Cached: 12.0k",
  "tokens-total": "Total: 21.8k",
  "cache-hit-rate": "Cache Hit: 58.3%",
  "input-speed": "In: 200.0 t/s",
  "output-speed": "Out: 50.0 t/s",
  "total-speed": "Total: 250.0 t/s",
  "five-hour-usage": "5h: 42.0%",
  "five-hour-reset-timer": "5h Reset: 2hr 8m",
  "weekly-usage": "Weekly: 17.0%",
  "weekly-reset-timer": "Weekly Reset: 2d 7hr 42m",
  "session-clock": "Session: 1hr 30m",
  "session-name": "Session: hello there",
  "claude-session-id": "Session ID: 01a2b617-55c8-71b0-9fdd-96fe19075e2d",
  "codex-session-id": "Session ID: 01a2b617-55c8-71b0-9fdd-96fe19075e2d",
  "version": "v0.180.0",
  "current-working-dir": "cwd: /work/project",
  "sandbox-status": "SB: ●",
  "terminal-width": "Term: 500",
  "free-memory": "Mem: 4.0G/16.0G",
  "custom-text": "my-text",
  "custom-symbol": "@",
  "custom-command": "from-command",
};

beforeEach(() => resetSpeedTrackerMemoryCache());

describe("Footer", () => {
  // Outside fullscreen Codex shows only the first row, and many terminals are 80 columns wide.
  it("shows a new user when the limit resets, in the first 80 columns of the first row", () => {
    const [first, ...others] = rows(footer().subject.render(snapshot()));
    expect(first!.slice(0, 80)).toMatch(/^Model: GPT-5\.6 Terra \| Weekly Reset: \d+d \d+hr \d+m \| Context: \[[█░]{16}\]/);
    expect(first).toContain("feat/footer | (+5,-2) | cwd: ");
    expect(others).toHaveLength(2);
  });

  it("leaves nothing empty in the default layout when Codex sends no limits and no usage", () => {
    const { subject } = footer();
    const drawn = rows(subject.render({ ...snapshot({ usage: null }), account: null }));
    expect(drawn[0]).toMatch(/^Model: GPT-5\.6 Terra \| . feat\/footer \| \(\+5,-2\) \| cwd: \S+$/);
    for (const row of drawn) expect(row).not.toMatch(/\|\s*\||^\s*\||\|\s*$|: *(\||$)|\[Loading\]/);
  });

  // Codex's own spacer fills the whole row. By Codex's count the fixture has used 3% of its context.
  it.each([
    ["full-minus-40", 60, 460],
    ["full-until-compact", 60, 494],
    ["full-until-compact", 2, 460],
  ] as const)("keeps columns free on the right with %s and a threshold of %d%%", (flexMode, compactThreshold, columns) => {
    for (const enabled of [false, true]) {
      const items: WidgetItem[] = [{ id: "a", type: "model" }, { id: "b", type: "flex-separator" }, { id: "c", type: "git-branch" }];
      const settings: Settings = { ...layout(items), flexMode, compactThreshold, powerline: { ...DEFAULT_SETTINGS.powerline, enabled } };
      const drawn = (width: ReadFacts["width"]) => footer(() => settings, () => ({ ...knownFacts(), width })).subject.render(snapshot());
      expect(rows(drawn(500))[0]).toHaveLength(columns);
      expect(JSON.stringify(drawn(null))).toContain('{"type":"spacer"}');
    }
  });

  // 0.29 * 100 is 28.999999999999996.
  it("keeps the columns free from the threshold itself", () => {
    const settings: Settings = { ...layout([{ id: "a", type: "model" }, { id: "b", type: "flex-separator" }, { id: "c", type: "git-branch" }]), flexMode: "full-until-compact", compactThreshold: 29 };
    const [row] = renderStatusLines(settings, { data: { payload_version: 1, usage: { context_used: 0.29 } }, isPreview: false, now: new Date(0), terminalWidth: 100, flexMarker: "\u0001" });
    expect(getVisibleWidth(row!)).toBe(60);
  });

  it("asks for the facts once per read, with a revision that follows the snapshot", () => {
    const requests: ReadRequest[] = [];
    const { subject } = footer(undefined, (request) => {
      requests.push(request);
      return knownFacts();
    });
    subject.render(snapshot());
    subject.render(snapshot());
    subject.render(snapshot({ name: "renamed" }));
    expect(requests).toHaveLength(3);
    expect(requests[0]!.thread).toEqual({ id: "01a2b617-55c8-71b0-9fdd-96fe19075e2d", cwd: "/work/project" });
    expect(requests[0]!.needs).toEqual({ pr: false, json: false, memory: true, width: false });
    expect(requests[1]!.revision).toBe(requests[0]!.revision);
    expect(requests[2]!.revision).not.toBe(requests[0]!.revision);
  });

  it("gives that thread's last good tree when rendering fails", () => {
    let broken = false;
    const { subject } = footer(undefined, () => {
      if (broken) throw new Error("no facts");
      return knownFacts();
    });
    const first = subject.render(snapshot({ id: "a", name: "first" }));
    broken = true;
    expect(subject.render(snapshot({ id: "a", name: "later" }))).toBe(first);
    expect(subject.render(snapshot({ id: "b" }))).toEqual(FAILED);
  });

  it("gives the last good tree when the renderer itself throws through a widget", () => {
    // A separator asks the widget before it for its colour, outside the renderer's per-widget guard.
    const settings: Settings = {
      ...layout([{ id: "1", type: "model" }, { id: "2", type: "separator" }, { id: "3", type: "version" }]),
      inheritSeparatorColors: true,
    };
    const errors: unknown[] = [];
    const { subject } = footer(() => settings, undefined, (error) => errors.push(error));
    const first = subject.render(snapshot());
    const color = spyOn(ModelWidget.prototype, "getDefaultColor").mockImplementation(() => {
      throw new Error("no colour");
    });
    try {
      expect(subject.render(snapshot({ name: "later" }))).toBe(first);
      expect(errors).toEqual([new Error("no colour")]);
    } finally {
      color.mockRestore();
    }
  });

  it("keeps no tree for a snapshot without a thread id", () => {
    let broken = false;
    const { subject } = footer(undefined, () => {
      if (broken) throw new Error("no facts");
      return knownFacts();
    });
    expect(subject.render(snapshot({ id: undefined, name: "one conversation" }))).not.toEqual(FAILED);
    broken = true;
    expect(subject.render(snapshot({ id: undefined, name: "another" }))).toEqual(FAILED);
  });

  it("reports each distinct error message once", () => {
    let message = "first";
    const errors: unknown[] = [];
    const { subject } = footer(undefined, () => {
      throw new Error(message);
    }, (error) => errors.push(error));
    subject.render(snapshot({ id: "a" }));
    subject.render(snapshot({ id: "b" }));
    message = "second";
    subject.render(snapshot({ id: "a" }));
    message = "first";
    subject.render(snapshot({ id: "a" }));
    expect(errors).toEqual([new Error("first"), new Error("second")]);
  });

  it("remembers at most 50 messages, and reports no new one after that", () => {
    let message = "";
    const errors: unknown[] = [];
    const { subject } = footer(undefined, () => {
      throw new Error(message);
    }, (error) => errors.push(error));
    for (let i = 0; i <= 60; i += 1) {
      message = `failure ${i}`;
      subject.render(snapshot());
    }
    message = "failure 0";
    subject.render(snapshot());
    expect(errors).toHaveLength(50);
  });

  it("does not let the error report throw into render", () => {
    const { subject } = footer(undefined, () => {
      throw new Error("no facts");
    }, () => {
      throw new Error("no log");
    });
    expect(subject.render(snapshot())).toEqual(FAILED);
  });

  it("gives the fixed line, and never throws, when nothing was ever good", () => {
    const fail = (): never => {
      throw new Error("broken");
    };
    const { subject } = footer(fail, fail);
    for (const value of [snapshot(), undefined, null, "text", []]) {
      expect(subject.render(value)).toEqual(FAILED);
    }
  });

  it("gives `codex` for a layout with nothing to show", () => {
    const { subject } = footer(() => layout([{ id: "1", type: "git-review" }]), () => ({ ...knownFacts(), local: {} }));
    expect(rows(subject.render(snapshot()))).toEqual(["codex"]);
  });

  it("shows the other widgets while one still waits for its first value", () => {
    const waiting: ReadFacts = {
      ...knownFacts(),
      local: {},
      source: { git: () => undefined, changes: () => undefined, command: () => undefined },
    };
    const settings = layout([
      { id: "1", type: "model" },
      { id: "2", type: "separator" },
      { id: "3", type: "git-branch" },
      { id: "4", type: "separator" },
      { id: "5", type: "git-changes" },
      { id: "6", type: "separator" },
      { id: "7", type: "custom-command", commandPath: "date" },
    ]);
    const { subject } = footer(() => settings, () => waiting);
    expect(rows(subject.render(snapshot()))).toEqual(["Model: GPT-5.6 Terra | [Loading]"]);
  });

  it("keeps the trees of at most 50 threads, dropping the least recently drawn", () => {
    let broken = false;
    const { subject } = footer(undefined, () => {
      if (broken) throw new Error("no facts");
      return knownFacts();
    });
    for (let i = 0; i < 50; i += 1) subject.render(snapshot({ id: `t${i}` }));
    subject.render(snapshot({ id: "t0" }));
    subject.render(snapshot({ id: "t50" }));
    broken = true;
    expect(subject.render(snapshot({ id: "t1" }))).toEqual(FAILED);
    for (const id of ["t0", "t2", "t50"]) expect(subject.render(snapshot({ id }))).not.toEqual(FAILED);
  });

  it("keeps the speed of at most 200 sessions in memory", () => {
    const settings = layout([{ id: "1", type: "output-speed" }]);
    const { subject, clock } = footer(() => settings);
    const draw = (id: string, output: number) => {
      const value = snapshot({ id });
      value.thread.usage.total.output_tokens = output;
      return rows(subject.render(value))[0];
    };
    for (let i = 0; i <= 200; i += 1) draw(`s${i}`, 100);
    clock.now = new Date(START.getTime() + 10_000);
    // Of 201 sessions exactly the oldest is gone. Asked first, the next oldest drops nothing.
    expect(draw("s1", 600)).toBe("Out: 50.0 t/s");
    expect(draw("s0", 600)).not.toBe("Out: 50.0 t/s");
  });

  it("shows the speeds over 100 reads and writes nothing to disk", () => {
    const settings = layout([
      { id: "1", type: "input-speed" },
      { id: "2", type: "separator" },
      { id: "3", type: "output-speed", metadata: { windowSeconds: "60" } },
    ]);
    const { subject, clock, paths } = footer(() => settings);
    let tree: UiNode = "";
    for (let i = 0; i < 100; i += 1) {
      clock.now = new Date(START.getTime() + i * 1_000);
      const value = snapshot();
      value.thread.usage.total.total_input_tokens += i * 100;
      value.thread.usage.total.output_tokens += i * 10;
      tree = subject.render(value);
    }
    expect(rows(tree)).toEqual(["In: 100.0 t/s | Out: 10.0 t/s"]);
    expect(readdirSync(paths.home, { recursive: true })).toEqual([]);
  });

  it("every widget shows a value", () => {
    const expected: Record<WidgetType, string> = EXPECTED;
    expect(Object.keys(expected).sort()).toEqual(WIDGET_MANIFEST.map((entry) => entry.type).sort());
    const items = (Object.keys(expected) as WidgetType[])
      .filter((type) => type !== "separator" && type !== "flex-separator")
      .map((type): WidgetItem => ({
        id: type,
        type,
        ...(type === "custom-text" ? { customText: "my-text" } : {}),
        ...(type === "custom-symbol" ? { customSymbol: "@" } : {}),
        ...(type === "custom-command" ? { commandPath: "date" } : {}),
      }));
    const separated = (line: WidgetItem[]) =>
      line.flatMap((item, i) => (i ? [{ id: `s${item.id}`, type: "separator" as const }, item] : [item]));
    const third = Math.ceil(items.length / 3);
    const [first, ...others] = separated(items.slice(0, third));
    const settings = layout(
      [first!, { id: "flex", type: "flex-separator" }, ...others.slice(1)],
      separated(items.slice(third, 2 * third)),
      separated(items.slice(2 * third)),
    );
    const { subject, clock } = footer(() => settings);
    subject.render(snapshot());
    clock.now = new Date(START.getTime() + 10_000);
    const value = snapshot();
    value.thread.usage.total.total_input_tokens += 2_000;
    value.thread.usage.total.output_tokens += 500;
    const tree = subject.render(value);

    const shown = rows(tree).flatMap((row) => row.split(" | "));
    expect(shown).toEqual(items.map((item) => expected[item.type]));
    expect(rows(tree)).toHaveLength(3);
    expect(JSON.stringify(tree)).toContain('{"type":"spacer"}');
  });
});
