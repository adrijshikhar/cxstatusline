import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SETTINGS } from "../../src/types/Settings";
import type { RenderContext } from "../../src/types/RenderContext";
import type { WidgetItem } from "../../src/types/Widget";
import { formatSpeed, resetSpeedTrackerMemoryCache } from "../../src/utils/speed-tracker";
import { getWidget } from "../../src/utils/widgets";

type SpeedType = "input-speed" | "output-speed" | "total-speed";

const show = (type: SpeedType, context: RenderContext, item: Partial<WidgetItem> = {}) =>
  getWidget(type).render({ id: type, type, ...item }, context, DEFAULT_SETTINGS);

describe("Speed widgets", () => {
  let cacheDir: string;

  beforeEach(() => {
    resetSpeedTrackerMemoryCache();
    cacheDir = mkdtempSync(join(tmpdir(), "cx-speed-"));
  });
  afterEach(() => rmSync(cacheDir, { recursive: true, force: true }));

  /** One session as seen `seconds` after its start. */
  const at = (seconds: number, input: number, output: number, run_state = "working"): RenderContext => ({
    data: {
      payload_version: 1,
      session: { id: "one", started_at: "2026-09-23T12:00:00Z", run_state },
      usage: { input_tokens: input, output_tokens: output },
    },
    now: new Date(Date.parse("2026-09-23T12:00:00Z") + seconds * 1000),
    terminalWidth: 120,
    isPreview: false,
    commandCacheDir: cacheDir,
  });

  test("editor display shows session average by default and window when configured", () => {
    const widget = getWidget("input-speed");
    expect(widget.getEditorDisplay({ id: "in", type: "input-speed" }).modifierText).toBe("(session avg)");
    expect(widget.getEditorDisplay({ id: "in", type: "input-speed", metadata: { windowSeconds: "45" } }).modifierText).toBe("(45s window)");
  });

  test("formatSpeed shows no speed as an em dash, and thousands with a k", () => {
    for (const none of [null, -5, 0, Number.NaN, Number.POSITIVE_INFINITY]) expect(formatSpeed(none)).toBe("—");
    expect(formatSpeed(42.54)).toBe("42.5 t/s");
    expect(formatSpeed(1000)).toBe("1.0k t/s");
    expect(formatSpeed(99900)).toBe("99.9k t/s");
    expect(formatSpeed(42.5, { style: "whole" })).toBe("43 t/s");
    expect(formatSpeed(1250, { decimals: 2 })).toBe("1.25k t/s");
  });

  test.each([
    ["input-speed", "In: 85.2 t/s", "In: 31.5 t/s"],
    ["output-speed", "Out: 42.5 t/s", "Out: 26.8 t/s"],
    ["total-speed", "Total: 127.7 t/s", "Total: 58.3 t/s"],
  ] as const)("%s has a preview for the session and one for a window, and hides when there is no speed", (type, session, windowed) => {
    const preview = { ...at(0, 0, 0), isPreview: true };
    expect(show(type, preview)).toBe(session);
    expect(show(type, preview, { metadata: { windowSeconds: "30" } })).toBe(windowed);
    expect(show(type, preview, { rawValue: true })).toBe(session.replace(/^.*: /, ""));
    expect(getWidget(type).getHideableStates?.().map(({ key }) => key)).toEqual(["no-data"]);
    expect(show(type, at(0, 1000, 100), { metadata: { hide: "no-data" } })).toBeNull();
  });

  // As seen when resuming a thread that carries 370M input tokens from its history
  test("does not report absurd speeds on newly resumed sessions with historical tokens", () => {
    const resumed = { ...at(5, 370_095_134, 808_006, "ready"), commandCacheDir: undefined };
    expect(show("input-speed", resumed)).toBe("In: —");
    expect(show("output-speed", resumed)).toBe("Out: —");
  });

  test("averages over the turns of a session without counting idle time", () => {
    const all = (context: RenderContext) => [show("input-speed", context), show("output-speed", context), show("total-speed", context)];
    expect(all(at(0, 1000, 100))).toEqual(["In: —", "Out: —", "Total: —"]);
    // 2 seconds with 300 tokens in and 100 out
    const first = ["In: 150.0 t/s", "Out: 50.0 t/s", "Total: 200.0 t/s"];
    expect(all(at(2, 1300, 200))).toEqual(first);
    // Idle: the average stays, a window has nothing in it any more
    expect(all(at(5, 1300, 200, "ready"))).toEqual(first);
    expect(all(at(600, 1300, 200, "ready"))).toEqual(first);
    expect(show("output-speed", at(600, 1300, 200, "ready"), { metadata: { windowSeconds: "30" } })).toBe("Out: —");
    // Another 2 seconds with 300 in and 300 out: 600 and 400 tokens over 4 seconds of work
    expect(all(at(602, 1600, 500))).toEqual(["In: 150.0 t/s", "Out: 100.0 t/s", "Total: 250.0 t/s"]);
  });

  test("a live speed takes the widget's number style", () => {
    show("output-speed", at(0, 5000, 500));
    expect(show("output-speed", at(2, 5000, 600), { numberFormat: { style: "compact" } })).toBe("Out: 50 t/s");
  });

  test("persists speed metrics across commandCacheDir file IO", () => {
    expect(show("output-speed", at(0, 5000, 500))).toBe("Out: —");
    // Clear memory cache to force reading from disk
    resetSpeedTrackerMemoryCache();
    expect(show("output-speed", at(2, 5000, 600))).toBe("Out: 50.0 t/s");
  });

  test("widgets of one render add one sample for that moment", () => {
    show("input-speed", at(0, 10, 1));
    show("output-speed", at(0, 10, 1));
    expect(JSON.parse(readFileSync(join(cacheDir, "speed-one.json"), "utf8")).samples).toHaveLength(1);
  });
});
