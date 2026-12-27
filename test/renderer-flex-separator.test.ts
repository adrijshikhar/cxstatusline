import { describe, expect, it } from "bun:test";
import type { RenderContext } from "../src/types/RenderContext";
import type { Settings } from "../src/types/Settings";
import { CURRENT_VERSION } from "../src/types/Settings";
import type { WidgetItem } from "../src/types/Widget";
import { stripSgrCodes } from "../src/utils/ansi";
import { renderStatusLine, renderStatusLines } from "../src/utils/renderer";

function createSettings(overrides: Partial<Settings> = {}): Settings {
  return {
    version: CURRENT_VERSION,
    lines: [],
    flexMode: "full",
    compactThreshold: 60,
    colorLevel: 0,
    defaultPadding: "",
    defaultPaddingSide: "both",
    inheritSeparatorColors: false,
    globalBold: false,
    terminalWidthCacheTtlSeconds: 5,
    minimalistMode: false,
    powerline: {
      enabled: false,
      separators: ["\uE0B0"],
      separatorInvertBackground: [false],
      startCaps: [],
      endCaps: [],
      autoAlign: false,
      continueThemeAcrossLines: false,
    },
    ...overrides,
  };
}

const text = (id: string, customText: string): WidgetItem => ({ id, type: "custom-text", customText });
const FLEX: WidgetItem = { id: "flex", type: "flex-separator" };
const SPACE: WidgetItem = { id: "space", type: "separator", character: " " };

describe("renderer flex separator collapse", () => {
  const show = (widgets: WidgetItem[], terminalWidth: number | null, flexMode: Settings["flexMode"] = "full") =>
    stripSgrCodes(renderStatusLine(widgets, createSettings({ flexMode }), {
      data: { payload_version: 1 }, now: new Date("2026-09-02T12:00:00Z"), terminalWidth, isPreview: false,
    }));

  it("drops a spacing separator stranded against a flex separator when the widget between renders empty", () => {
    expect(show([text("a", "A"), SPACE, text("b", ""), FLEX, text("c", "C")], null)).toBe("A | C");
    expect(show([text("a", "A"), FLEX, text("b", ""), SPACE, text("c", "C")], null)).toBe("A | C");
  });

  it("keeps a stranded spacing separator when a known-width flex separator allocates no space", () => {
    // Full mode reserves six columns, leaving a ten-column render width.
    expect(show([text("a", "AAAAA"), SPACE, text("b", ""), FLEX, text("c", "CCCCC")], 16)).toBe("AAAAA C...");
  });

  it("keeps uncolored widget text that reads FLEX instead of treating it as a flex separator", () => {
    const widgets = [text("left", "left"), FLEX, text("literal", "FLEX"), text("right", "right")];
    expect(show(widgets, 40)).toBe(`left${" ".repeat(21)}FLEXright`);
    expect(show(widgets, null)).toBe("left | FLEXright");
  });

  it("keeps truncating when the reserved columns take the whole terminal", () => {
    expect(show([text("text", "abcdefghijklmnopqrstuvwxyz")], 40, "full-minus-40")).toBe("");
  });
});

describe("renderer flex marker", () => {
  const MARKER = "\u0001";
  const widgets = [text("a", "left"), FLEX, text("b", "right")];
  const contextFor = (terminalWidth: number | null, flexMarker?: string): RenderContext => ({
    data: { payload_version: 1 },
    now: new Date("2026-09-02T12:00:00Z"),
    terminalWidth,
    isPreview: false,
    ...(flexMarker === undefined ? {} : { flexMarker }),
  });
  const powerline = createSettings({
    colorLevel: 3,
    powerline: { ...createSettings().powerline, enabled: true },
  });

  for (const terminalWidth of [null, 100]) {
    it(`puts one marker and no padding where the separator was, width ${terminalWidth}`, () => {
      const out = renderStatusLine(widgets, createSettings(), contextFor(terminalWidth, MARKER));
      expect(out).toBe(`left${MARKER}right`);
    });

    it(`puts one marker and no padding in a Powerline row, width ${terminalWidth}`, () => {
      const out = stripSgrCodes(renderStatusLine(widgets, powerline, contextFor(terminalWidth, MARKER)));
      expect(out).toBe(`left${MARKER}right`);
    });
  }

  it("leaves the output without a marker as it was", () => {
    for (const settings of [createSettings(), powerline]) {
      expect(stripSgrCodes(renderStatusLine(widgets, settings, contextFor(100)))).toBe(`left${" ".repeat(85)}right`);
    }
    expect(renderStatusLine(widgets, createSettings(), contextFor(null))).toBe("left | right");
    expect(stripSgrCodes(renderStatusLine(widgets, powerline, contextFor(null)))).toBe("left right");
  });

  it("shortens a long row as before, counting the marker as zero columns", () => {
    for (const settings of [createSettings(), powerline]) {
      // 'full' mode reserves six columns, so nine are left for "left" + "right".
      const fits = stripSgrCodes(renderStatusLine(widgets, settings, contextFor(15, MARKER)));
      expect(fits).toBe(`left${MARKER}right`);
      const cut = stripSgrCodes(renderStatusLine(widgets, settings, contextFor(14, MARKER)));
      expect(cut).toBe(`left${MARKER}r...`);
    }
  });

  it("cannot be forged by Custom Text", () => {
    const forged = [text("a", `le${MARKER}ft`)];
    for (const settings of [createSettings(), powerline]) {
      const out = stripSgrCodes(renderStatusLine(forged, settings, contextFor(100, MARKER)));
      expect(out).toBe("left");
    }
  });

  it("drops a row that holds nothing but a marker", () => {
    const settings = createSettings({ lines: [[text("e", ""), FLEX]] });
    expect(renderStatusLines(settings, contextFor(100, MARKER))).toEqual(["codex"]);
  });
});
