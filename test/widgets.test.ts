import { expect, test } from "bun:test";
import type { WidgetItem, WidgetType } from "../src/types";
import type { RenderContext } from "../src/types/RenderContext";
import { WidgetTypeSchema } from "../src/types/Widget";
import { DEFAULT_SETTINGS } from "../src/types/Settings";
import { COLOR_MAP } from "../src/utils/colors";
import { WIDGET_MANIFEST } from "../src/utils/widget-manifest";
import { getWidget } from "../src/utils/widgets";

const now = new Date("2026-09-03T12:00:00Z");
const fullContext: RenderContext = {
  data: {
    payload_version: 1,
    model: { name: "gpt-5-codex", reasoning: "high" },
    git: { branch: "main", changes: { additions: 12, deletions: 3 }, pr: 42 },
    usage: {
      context_used: 0.25,
      context_remaining: 0.75,
      context_tokens: 50_000,
      context_window: 200_000,
      used_tokens: 51_234,
      input_tokens: 1_000,
      output_tokens: 500,
      cached_input_tokens: 250,
      five_hour: { used: 0.31, resets_at: "2026-09-03T14:00:00Z" },
      weekly: { used: 0.08, resets_at: "2026-09-08T00:00:00Z" },
    },
    session: {
      id: "0192a7f0-6c3e-7c1a-9b1e-3f5c2d1a0b9c",
      cwd: "/repo/cxstatusline",
      project_root: "/repo/cxstatusline",
      hostname: "host",
      approval_mode: "on-request",
      permissions: "workspace-write",
      run_state: "ready",
      codex_version: "0.152.1",
      started_at: "2026-09-03T11:59:50Z",
      thread_title: "Port widgets",
    },
  },
  now,
  terminalWidth: 120,
  freeMemoryBytes: 2 * 1024 ** 3,
  usageData: {
    fiveHourUsage: 31,
    fiveHourResetAt: "2026-09-03T14:00:00Z",
    weeklyUsage: 8,
    weeklyResetAt: "2026-09-08T00:00:00Z",
  },
  isPreview: false,
};

// Fields the user-defined widgets need before they render anything.
const CUSTOM_FIELDS: Partial<Record<WidgetType, Partial<WidgetItem>>> = {
  "custom-text": { customText: "[PROD]" },
  "custom-symbol": { customSymbol: "⚡" },
};
const item = (type: WidgetType, rawValue = false): WidgetItem => ({ id: type, type, rawValue, ...CUSTOM_FIELDS[type] });
const render = (type: WidgetType, context = fullContext): string | null =>
  getWidget(type).render(item(type), context, DEFAULT_SETTINGS);

test("manifest and schema contain exactly the same widget IDs", () => {
  expect(new Set(WIDGET_MANIFEST.map((entry) => entry.type))).toEqual(new Set(WidgetTypeSchema.options));
});

test("canonical widgets use Codex payload values", () => {
  expect(Object.fromEntries([
    "model", "thinking-effort", "git-branch", "git-changes", "git-review", "current-working-dir", "git-root-dir",
    "sandbox-status", "claude-session-id", "version",
  ].map((type) => [type, render(type as WidgetType)]))).toEqual({
    model: "Model: gpt-5-codex",
    "thinking-effort": "Thinking: high",
    "git-branch": "⎇ main",
    "git-changes": "(+12,-3)",
    "git-review": "PR #42",
    "current-working-dir": "cwd: /repo/cxstatusline",
    "git-root-dir": "cxstatusline",
    "sandbox-status": "SB: ●",
    "claude-session-id": "Session ID: 0192a7f0-6c3e-7c1a-9b1e-3f5c2d1a0b9c",
    version: "v0.152.1",
  });
});

test("model retains parenthetical names exactly", () => {
  const context: RenderContext = {
    ...fullContext,
    data: { payload_version: 1, model: { name: "gpt-5-codex (high)" } },
  };
  expect(render("model", context)).toBe("Model: gpt-5-codex");
});

test("project root retains backslash paths exactly", () => {
  const context: RenderContext = {
    ...fullContext,
    data: { payload_version: 1, session: { project_root: "C:\\repo\\cxstatusline" } },
  };
  expect(render("git-root-dir", context)).toBe("cxstatusline");
});

test("data widgets omit unavailable values without hiding environment widgets", () => {
  const context: RenderContext = { ...fullContext, data: { payload_version: 1 }, usageData: undefined };
  for (const type of ["model", "thinking-effort", "git-review", "tokens-input", "tokens-output", "tokens-cached", "tokens-total", "five-hour-usage", "weekly-usage", "session-name", "claude-session-id", "version", "current-working-dir", "sandbox-status"] as const) {
    expect(render(type, context), type).toBeNull();
  }
  for (const type of ["custom-text", "custom-symbol"] as const) expect(getWidget(type).render({ id: type, type }, context, DEFAULT_SETTINGS), type).toBe("");
  expect(render("terminal-width", context)).not.toBeNull();
  expect(render("free-memory", context)).not.toBeNull();
});

test("cache hit rate uses cumulative Codex counters", () => {
  const context: RenderContext = {
    ...fullContext,
    data: { payload_version: 1, usage: { input_tokens: 1_000, cached_input_tokens: 750 } },
  };
  expect(render("cache-hit-rate", context)).toBe("Cache Hit: 75.0%");
});

test("speed is the cumulative session average", () => {
  expect(render("input-speed")).toBe("In: 100.0 t/s");
  expect(render("output-speed")).toBe("Out: 50.0 t/s");
  expect(render("total-speed")).toBe("Total: 150.0 t/s");
});

test("speed widgets omit unavailable counters instead of rendering null", () => {
  const context: RenderContext = { ...fullContext, data: { payload_version: 1, session: { started_at: fullContext.data.session?.started_at } } };
  expect(render("input-speed", context)).toBeNull();
  expect(render("output-speed", context)).toBeNull();
  expect(render("total-speed", context)).toBeNull();
});

const noData: RenderContext = { ...fullContext, data: { payload_version: 1 }, usageData: undefined };
const noTokens: RenderContext = { ...fullContext, data: { payload_version: 1, usage: { input_tokens: 0, output_tokens: 0, cached_input_tokens: 0 } } };
const noUsage: RenderContext = { ...noData, usageData: { error: "rate-limited" } };
const anHourIn: RenderContext = { ...fullContext, now: new Date("2026-09-03T12:59:50Z") };

test.each([
  ["git-branch", "no-git", noData, "⎇ no git"],
  ["git-changes", "no-git", noData, "(no git)"],
  ["git-root-dir", "no-git", noData, "no git"],
  ["cache-hit-rate", "zero", noData, "Cache Hit: n/a"],
  ["tokens-input", "zero", noTokens, "In: 0"],
  ["tokens-output", "zero", noTokens, "Out: 0"],
  ["tokens-total", "zero", noTokens, "Total: 0"],
  ["tokens-cached", "zero", noTokens, "Cached: 0"],
  ["session-clock", "zero", fullContext, "Session: <1m"],
  ["five-hour-usage", "no-data", noUsage, "[Rate limited]"],
  ["weekly-usage", "no-data", noUsage, "[Rate limited]"],
] as const)("%s can be hidden when it is %s, and only then", (type, state, nothing, shown) => {
  const widget = getWidget(type);
  const hiding = { ...item(type), metadata: { hide: state } };
  expect(widget.getHideableStates?.().map(({ key }) => key)).toEqual([state]);
  expect(widget.render(item(type), nothing, DEFAULT_SETTINGS)).toBe(shown);
  expect(widget.render(hiding, nothing, DEFAULT_SETTINGS)).toBeNull();
  expect(widget.render(hiding, anHourIn, DEFAULT_SETTINGS)).toBe(widget.render(item(type), anHourIn, DEFAULT_SETTINGS));
  expect(widget.render(hiding, anHourIn, DEFAULT_SETTINGS)).not.toBeNull();
});

test("every widget has a name of its own, a description, a category and a color there is", () => {
  // Leaves out the second ID of a widget that has two
  const types = WIDGET_MANIFEST.map(({ type }) => type).filter((type) => type !== "codex-session-id" && type !== "flex-separator");
  for (const type of types) {
    const widget = getWidget(type);
    expect(widget.getDisplayName(), type).toBeTruthy();
    expect(widget.getEditorDisplay({ id: "x", type }).displayText, type).toStartWith(widget.getDisplayName());
    expect([widget.getDescription(), widget.getCategory()].every(Boolean), type).toBe(true);
    expect(widget.getDisplayName(), type).not.toContain("Claude");
    expect(widget.supportsColors(item(type)), type).toBe(type !== "separator");
    const color = widget.getDefaultColor();
    expect(/^hex:[0-9A-Fa-f]{6}$/.test(color) || COLOR_MAP.some(({ name }) => name === color), `${type} is ${color}`).toBe(true);
  }
  expect(new Set(types.map((type) => getWidget(type).getDisplayName())).size).toBe(types.length);
});

test("the editor offers raw values and number styles for the widgets that they change", () => {
  const preview: RenderContext = { ...fullContext, isPreview: true };
  const styled: string[] = [];
  for (const { type } of WIDGET_MANIFEST) {
    const widget = getWidget(type);
    const show = (change: Partial<WidgetItem>) => widget.render({ ...item(type), ...change }, preview, DEFAULT_SETTINGS);
    expect(widget.supportsRawValue(), type).toBe(show({ rawValue: true }) !== show({}));
    if (show({ numberFormat: { decimals: 3 } }) === show({})) continue;
    styled.push(type);
    expect(widget.supportsNumberFormat?.(), type).toBe(true);
  }
  expect(styled).toEqual(expect.arrayContaining(["context-percentage", "tokens-input", "output-speed", "free-memory"]));
});

test("no widget binds a key that the items editor adds for it", () => {
  for (const { type } of WIDGET_MANIFEST) {
    const widget = getWidget(type);
    const keys = (widget.getCustomKeybinds?.({ id: "x", type }) ?? []).map(({ key }) => key);
    expect(new Set(keys).size, type).toBe(keys.length);
    if (widget.getHideableStates?.().length) expect(keys, `${type} binds 'h'`).not.toContain("h");
    if (widget.getLabelPrefix) expect(keys, `${type} binds 'e'`).not.toContain("e");
  }
});

test("widgets with getLabelPrefix render custom label override from metadata", () => {
  const item: WidgetItem = { id: "m", type: "model", metadata: { label: "MyModel: " } };
  const widget = getWidget("model");
  expect(widget.render(item, fullContext, DEFAULT_SETTINGS)).toBe("MyModel: gpt-5-codex");
});
