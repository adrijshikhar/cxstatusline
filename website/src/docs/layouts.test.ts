import { describe, expect, test } from "bun:test";
import { DEFAULT_SETTINGS } from "../../../src/types/Settings";
import { exportShort, previewImport } from "../../../src/utils/presets";
import { cutAt, fit, spotsOf, textOf, type Part } from "./codex-rows";
import { LAYOUTS, layoutOf, nameOfLayout, startFrom } from "./layouts";
import { visibleRows } from "./Rows";
import { sample } from "./sample";
import { withTheme } from "./your-footer";

const text = (letters: string, background?: string): Part => ({ runs: [{ text: letters, style: {} }], ...(background && { background }) });

describe("layouts", () => {
  test("each shows all of its rows, and is recognized", () => {
    for (const name of LAYOUTS) {
      const settings = layoutOf(name);
      expect(nameOfLayout(settings), name).toBe(name);
      expect(visibleRows(settings, sample()), name).toHaveLength(name === "Empty" ? 0 : settings.lines.length);
      if (name !== "Empty") expect(nameOfLayout(previewImport(JSON.parse(exportShort(settings))).settings), name).toBe(name);
    }
    expect(nameOfLayout({ ...DEFAULT_SETTINGS, lines: [[], ...layoutOf("One row").lines] })).toBeUndefined();
    expect(nameOfLayout({ ...DEFAULT_SETTINGS, lines: [[{ id: "1", type: "version" }]] })).toBeUndefined();
  });

  test("starting from one keeps the theme and the space it brings, and nothing else", () => {
    const now = { ...withTheme(DEFAULT_SETTINGS, "nord"), globalBold: true };
    const next = startFrom("Git", now);
    expect(next).toMatchObject({ powerline: now.powerline, defaultPadding: now.defaultPadding, globalBold: false });
    expect(nameOfLayout(next)).toBe("Git");
    expect(startFrom("Default", { ...DEFAULT_SETTINGS, globalBold: true, defaultPadding: "  " })).toEqual(DEFAULT_SETTINGS);
  });
});

describe("where the widgets stand in a row", () => {
  test("one after the other, in columns, also when two are the same", () => {
    expect(spotsOf([text("v1 | ⎇ main | v1")], ["v1", "⎇ main", "v1"], 40)).toEqual([{ from: 0, to: 2 }, { from: 5, to: 11 }, { from: 14, to: 16 }]);
  });
  test("a flex separator pushes what comes after it", () => {
    expect(spotsOf([text("a"), "spacer", text("b"), "spacer", text("c")], ["a", "b", "c"], 23)).toEqual([{ from: 0, to: 1 }, { from: 11, to: 12 }, { from: 22, to: 23 }]);
  });
  test("one that shows nothing or is not in the row has no place, and the others keep theirs", () => {
    expect(spotsOf([text("a | c")], ["a", "", "missing", "c"], 9)).toEqual([{ from: 0, to: 1 }, undefined, undefined, { from: 4, to: 5 }]);
  });
  test("the letters of a widget are without the symbols of its theme", () => {
    expect(textOf([text(" Model ", "red"), text("\uE0B0")])).toBe("Model");
  });
  test("the cut is where the ellipsis stands", () => {
    const parts = [text("one two three", "red"), text("four", "blue")];
    expect(cutAt(parts, fit(parts, 40))).toBe(Infinity);
    expect(cutAt(parts, fit(parts, 10))).toBe(9);
    // "three" does not fit in what is left, and leaves room after the ellipsis.
    expect(cutAt([text("one twenty-three")], fit([text("one twenty-three")], 9))).toBeLessThan(9);
  });
});
