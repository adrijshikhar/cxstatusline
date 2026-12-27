import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { DEFAULT_SETTINGS } from "../../src/types/Settings";
import type { RenderContext } from "../../src/types/RenderContext";
import type { WidgetItem, WidgetType } from "../../src/types/Widget";
import { calculateContextPercentageMetrics } from "../../src/utils/context-percentage";
import { getContextWindowMetrics } from "../../src/utils/context-window";
import { getContextConfig, resetContextWindowEnvCache } from "../../src/utils/model-context";
import { getWidget } from "../../src/utils/widgets";

const show = (type: WidgetType, data: object, metadata?: WidgetItem["metadata"]) =>
  getWidget(type).render({ id: type, type, metadata }, { data, now: new Date(), terminalWidth: 80, isPreview: false } as RenderContext, DEFAULT_SETTINGS);

// Every variable that src/utils/model-context.ts reads, so that no test depends on the shell it runs in
const NAMES = [
  "CXSTATUSLINE_CONTEXT_WINDOW_SIZE", "CCSTATUSLINE_CONTEXT_WINDOW_SIZE", "CXSTATUSLINE_CONTEXT_SIZE_FALLBACK", "CCSTATUSLINE_CONTEXT_SIZE_FALLBACK",
  "DISABLE_AUTO_COMPACT", "DISABLE_COMPACT", "CODEX_AUTO_COMPACT_WINDOW", "CLAUDE_CODE_AUTO_COMPACT_WINDOW",
  "CODEX_AUTOCOMPACT_PCT_OVERRIDE", "CLAUDE_AUTOCOMPACT_PCT_OVERRIDE",
];
let saved: (string | undefined)[] = [];
beforeEach(() => {
  saved = NAMES.map((name) => process.env[name]);
  for (const name of NAMES) delete process.env[name];
  resetContextWindowEnvCache();
});
afterEach(() => {
  NAMES.forEach((name, i) => {
    if (saved[i] === undefined) delete process.env[name];
    else process.env[name] = saved[i];
  });
  resetContextWindowEnvCache();
});

// Output tokens aren't in the context until the next turn reads them back as input
describe("output tokens are left out of the context percentage", () => {
  it("worked out from Codex's usage payload", () => {
    const data = {
      payload_version: 1,
      usage: { context_window: 200_000, context_tokens: 50_000, used_tokens: 80_000, input_tokens: 1000, output_tokens: 200, cached_input_tokens: 700 },
    };
    expect(getContextWindowMetrics(data)).toMatchObject({
      windowSize: 200_000, usedTokens: 80_000, contextLengthTokens: 50_000, usedPercentage: 25, remainingPercentage: 75,
      totalInputTokens: 1000, totalOutputTokens: 200, cachedTokens: 700,
    });
    expect(show("context-percentage", data)).toBe("Ctx Used: 25.0%");
  });

  it("worked out from a current_usage object", () => {
    const current_usage = { input_tokens: 10_000, output_tokens: 30_000, cache_creation_input_tokens: 2000, cache_read_input_tokens: 18_000 };
    const data = { context_window: { context_window_size: 200_000, current_usage, total_input_tokens: 4567, total_output_tokens: 890 } };
    expect(getContextWindowMetrics(data)).toEqual({
      windowSize: 200_000, usedTokens: 60_000, contextLengthTokens: 30_000, usedPercentage: 15, remainingPercentage: 85,
      totalInputTokens: 4567, totalOutputTokens: 890, cachedTokens: 20_000, totalTokens: 60_000,
    });
    expect(calculateContextPercentageMetrics({ data } as never)).toEqual({ usedPercentage: 15, windowSize: 200_000 });
  });
});

describe("context window environment overrides", () => {
  it.each([
    ["1000000", 1_000_000], ["1M", 1_000_000], ["500k", 500_000], ["  1_500,000  ", 1_500_000], ["1.5M", 1_500_000],
    ["invalid", 200_000], ["0", 200_000], ["   ", 200_000], ["1.5", 200_000],
  ])("reads %j as %d tokens, with 200k reported", (value, tokens) => {
    process.env.CXSTATUSLINE_CONTEXT_WINDOW_SIZE = value;
    expect(getContextConfig("gpt-4o", 200_000)).toEqual({ maxTokens: tokens, usableTokens: tokens * 0.8 });
  });

  it("falls back to CCSTATUSLINE_CONTEXT_WINDOW_SIZE, and to a size of its own when none is reported", () => {
    process.env.CCSTATUSLINE_CONTEXT_WINDOW_SIZE = "800k";
    expect(getContextConfig("gpt-4o", 200_000).maxTokens).toBe(800_000);
    process.env.CXSTATUSLINE_CONTEXT_WINDOW_SIZE = "1M";
    expect(getContextConfig("gpt-4o", 200_000).maxTokens).toBe(1_000_000);
    delete process.env.CXSTATUSLINE_CONTEXT_WINDOW_SIZE;
    delete process.env.CCSTATUSLINE_CONTEXT_WINDOW_SIZE;
    process.env.CXSTATUSLINE_CONTEXT_SIZE_FALLBACK = "400k";
    expect(getContextConfig(undefined, null).maxTokens).toBe(400_000);
  });

  it("is what the widgets measure against", () => {
    process.env.CXSTATUSLINE_CONTEXT_WINDOW_SIZE = "1M";
    const context_window = { context_window_size: 200_000, used_percentage: 50 };
    // 100k of the reported 200k is 10% of 1M
    expect(calculateContextPercentageMetrics({ data: { context_window } } as never)).toEqual({ usedPercentage: 10, windowSize: 1_000_000 });
    expect(show("context-window", { context_window })).toBe("Win: 1.0M");
    expect(show("context-bar", { context_window: { ...context_window, current_usage: { input_tokens: 100_000 } } })).toContain("100k/1.0M (10%)");
  });
});

describe("Context Bar", () => {
  const data = { payload_version: 1, usage: { context_window: 200_000, context_tokens: 50_000 } };

  it("cycles through its bars", () => {
    const widget = getWidget("context-bar");
    let item: WidgetItem = { id: "bar", type: "context-bar" };
    const seen = Array.from({ length: 5 }, () => {
      item = widget.handleEditorAction!("toggle-progress", item)!;
      return [item.metadata?.display, widget.getEditorDisplay(item).modifierText];
    });
    expect(seen).toEqual([
      ["progress", "(long bar)"], ["slider", "(short bar)"], ["slider-only", "(short bar only)"], ["line", "(line bar)"], ["progress-short", "(medium bar)"],
    ]);
  });

  it.each([
    ["progress-short", "Context: [████░░░░░░░░░░░░] 50k/200k (25%)"],
    ["progress", "Context: [████████░░░░░░░░░░░░░░░░░░░░░░░░] 50k/200k (25%)"],
    ["slider", "Context: ▓▓▓░░░░░░░ 50k/200k (25%)"],
    ["slider-only", "Context: ▓▓▓░░░░░░░"],
    ["line", "Context: ━━━━──────────── 50k/200k (25%)"],
  ])("draws %s the same live and in preview", (display, expected) => {
    expect(show("context-bar", data, { display })).toBe(expected);
    const preview = { data: { payload_version: 1 as const }, now: new Date(), terminalWidth: 80, isPreview: true };
    expect(getWidget("context-bar").render({ id: "bar", type: "context-bar", metadata: { display } }, preview, DEFAULT_SETTINGS)).toBe(expected);
  });
});
