import { describe, expect, it, test } from "bun:test";
import { countSeparatorSlots } from "../src/utils/separator-index";
import { countPowerlineThemeSlots, type PowerlineThemeSlotEntry } from "../src/utils/powerline-theme-index";
import { renderStatusLines } from "../src/utils/renderer";
import { DEFAULT_SETTINGS, type Settings } from "../src/types/Settings";
import type { WidgetItem } from "../src/types/Widget";
import type { RenderContext } from "../src/types/RenderContext";
import { renderSymbolSlotsEditor, type SymbolSlot } from "../src/widgets/shared/symbol-override";
import { createTui } from "./tui-harness";

const live: RenderContext = { data: { payload_version: 1 }, now: new Date(0), terminalWidth: 80, isPreview: false };

describe("separator-index merge boundaries", () => {
  it("carries a merge across a hidden widget that is merged too", () => {
    const widgets: WidgetItem[] = [
      { id: "1", type: "model", merge: true },
      { id: "hidden", type: "custom-text", merge: true },
      { id: "2", type: "context-length" },
    ];
    const preRendered = [
      { content: "model", widget: widgets[0]! },
      { content: "", widget: widgets[1]! },
      { content: "context", widget: widgets[2]! },
    ];

    expect(countSeparatorSlots(widgets, preRendered)).toBe(0);
  });

  it("ends a merge at a hidden widget that is not merged onward", () => {
    const widgets: WidgetItem[] = [
      { id: "1", type: "model", merge: true },
      { id: "hidden", type: "custom-text" },
      { id: "2", type: "context-length" },
    ];
    const preRendered = [
      { content: "model", widget: widgets[0]! },
      { content: "", widget: widgets[1]! },
      { content: "context", widget: widgets[2]! },
    ];

    expect(countSeparatorSlots(widgets, preRendered)).toBe(1);
  });
});

describe("powerline-theme-index merge boundaries", () => {
  const entry = (widget: WidgetItem, content = "content"): PowerlineThemeSlotEntry => ({
    widget,
    content,
  });

  it("carries a merge across a hidden widget that is merged too", () => {
    const entries: PowerlineThemeSlotEntry[] = [
      entry({ id: "1", type: "model", merge: true }),
      entry({ id: "2", type: "custom-text", merge: true }, ""),
      entry({ id: "3", type: "context-length" }),
    ];

    expect(countPowerlineThemeSlots(entries)).toBe(1);
  });

  it("ends a merge at a hidden widget that is not merged onward", () => {
    const entries: PowerlineThemeSlotEntry[] = [
      entry({ id: "1", type: "model", merge: true }),
      entry({ id: "2", type: "custom-text" }, ""),
      entry({ id: "3", type: "context-length" }),
    ];

    expect(countPowerlineThemeSlots(entries)).toBe(2);
  });
});

describe("renderer merge boundaries at empty widgets", () => {
  /** A, an empty widget and C on one line, with these merges on the first two. */
  const show = (mergeA?: boolean, mergeEmpty?: boolean, powerline?: Partial<Settings["powerline"]>) => {
    const lines: WidgetItem[][] = [[
      { id: "a", type: "custom-text", customText: "A", merge: mergeA },
      { id: "b", type: "custom-text", customText: "", merge: mergeEmpty },
      { id: "c", type: "custom-text", customText: "C" },
    ]];
    return renderStatusLines({
      ...DEFAULT_SETTINGS, lines, ...(powerline ? { colorLevel: 1, powerline: { ...DEFAULT_SETTINGS.powerline, ...powerline } } : { defaultSeparator: "|" }),
    }, live)[0]!;
  };

  it("ends a merge at an empty widget that is not merged, restoring the default separator", () => {
    expect(show(true)).toBe(show());
    expect(show(true)).toContain("|");
  });

  it("carries a merge across an empty widget that is merged too", () => {
    expect(show(true, true)).not.toContain("|");
  });

  it("ends a merge in powerline mode when intermediate widget is empty and not merged onward", () => {
    const powerline = { enabled: true, theme: "nord-aurora" };
    expect(show(true, false, powerline)).toBe(show(false, false, powerline));
    expect(show(true, true, powerline)).not.toBe(show(false, false, powerline));
  });
});

test("Shift+Tab blanks every symbol slot, and restores them when they are blank", async () => {
  const slots: SymbolSlot[] = [
    { id: "symbol1", label: "Symbol 1", defaultSymbol: "A" },
    { id: "symbol2", label: "Symbol 2", defaultSymbol: "B" },
  ];
  const blank = { symbol1: "", symbol2: "" };
  for (const [before, after] of [[undefined, blank], [blank, undefined]]) {
    let saved: WidgetItem | undefined;
    const editor = createTui(renderSymbolSlotsEditor({
      widget: { id: "w", type: "git-changes", metadata: before },
      onComplete: (item) => { saved = item; },
      onCancel: () => {},
    }, slots));
    try {
      expect(editor.lastFrame()).toContain("Symbol 1:");
      await editor.write("\x1b[Z");
      await editor.write("\r");
      expect(saved).toBeDefined();
      expect(saved!.metadata).toEqual(after);
    } finally {
      editor.cleanup();
    }
  }
});
