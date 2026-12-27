import { describe, expect, test } from "bun:test";
import { DEFAULT_SETTINGS } from "../../src/types/Settings";
import type { RenderContext } from "../../src/types/RenderContext";
import { getWidget } from "../../src/utils/widgets";

const now = new Date("2026-09-03T12:00:00Z");
const HOUR = 3_600_000;

// Two classes with the same text, so each needs its own run
describe.each([
  { type: "five-hour-usage", name: "5h Usage", label: "5h", preview: "31.0%", limit: "fiveHour", hours: 5 },
  { type: "weekly-usage", name: "Weekly Usage", label: "Weekly", preview: "12.0%", limit: "weekly", hours: 7 * 24 },
] as const)("$type", ({ type, name, label, preview, limit, hours }) => {
  const widget = getWidget(type);
  const base: RenderContext = { data: { payload_version: 1 }, now, terminalWidth: 120, isPreview: false };
  // 30% used with 20% of the window gone
  const resetsAt = new Date(now.getTime() + 0.8 * hours * HOUR).toISOString();
  const live: RenderContext = { ...base, usageData: { [`${limit}Usage`]: 30, [`${limit}ResetAt`]: resetsAt } };
  const show = (metadata: Record<string, string>, context = live, rawValue = false) =>
    widget.render({ id: "u", type, metadata, rawValue }, context, DEFAULT_SETTINGS);

  test("editor display and actions", () => {
    const item = { id: "u", type };
    expect(widget.getEditorDisplay(item)).toEqual({ displayText: name, modifierText: "(used)" });
    const inverted = widget.handleEditorAction!("toggle-invert", item)!;
    expect(widget.getEditorDisplay(inverted).modifierText).toBe("(remaining)");
    expect(widget.handleEditorAction!("toggle-cursor", item)?.metadata?.cursor).toBe("true");
    expect(widget.handleEditorAction!("toggle-progress", item)?.metadata?.display).toBe("progress");
    expect(widget.handleEditorAction!("unknown", item)).toBeNull();
    // The time cursor needs a bar to stand in
    const keys = (display?: string) => widget.getCustomKeybinds!({ ...item, metadata: display ? { display } : {} }).map(({ key }) => key);
    expect([keys(), keys("slider")]).toEqual([["p", "u"], ["p", "u", "t"]]);
  });

  test("preview", () => {
    const context = { ...base, isPreview: true };
    const percent = preview.replace(".", "\\.");
    expect(show({}, context)).toBe(`${label}: ${preview}`);
    expect(show({ display: "progress" }, context)).toMatch(new RegExp(`^${label}: \\[.{32}\\] ${percent}$`));
    expect(show({ display: "slider" }, context)).toMatch(new RegExp(`^${label}: .{10} ${percent}$`));
  });

  test("shows what is used, or what is left", () => {
    expect(show({})).toBe(`${label}: 30.0%`);
    expect(show({}, live, true)).toBe("30.0%");
    expect(show({ invert: "true" })).toBe(`${label}: 70.0%`);
  });

  // What is left shrinks as the window runs out, so there the cursor marks the time left
  test("the time cursor follows the scale of the bar", () => {
    expect(show({ cursor: "true", display: "slider" })).toBe(`${label}: ▓▓│░░░░░░░ 30.0%`);
    expect(show({ cursor: "true", display: "slider", invert: "true" })).toBe(`${label}: ▓▓▓▓▓▓▓░│░ 70.0%`);
    expect(show({ cursor: "true", display: "progress", invert: "true" })).toBe(`${label}: [██████████████████████░░░│░░░░░░] 70.0%`);
  });

  test("falls back to the limits in the payload, and shows nothing without any", () => {
    const data = { session: { rateLimits: { [limit]: { usedPercentage: 30, resetsAt } } } };
    expect(show({ cursor: "true", display: "slider" }, { ...base, data } as unknown as RenderContext)).toBe(`${label}: ▓▓│░░░░░░░ 30.0%`);
    expect(show({}, base)).toBeNull();
    expect(show({}, { ...base, usageData: {} })).toBeNull();
  });
});
