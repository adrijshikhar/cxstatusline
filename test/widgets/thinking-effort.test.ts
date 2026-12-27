import { describe, expect, it } from "bun:test";
import { DEFAULT_SETTINGS } from "../../src/types/Settings";
import type { RenderContext } from "../../src/types/RenderContext";
import type { WidgetItem } from "../../src/types/Widget";
import { ThinkingEffortWidget } from "../../src/widgets/ThinkingEffort";
import { formatThinkingEffort, type EffortDisplay } from "../../src/widgets/shared/effort-style";
import { renderStatusLines } from "../../src/utils/renderer";

describe("ThinkingEffortWidget", () => {
    const widget = new ThinkingEffortWidget();

    const createContext = (reasoning?: string): RenderContext => ({
        data: {
            payload_version: 1,
            model: { reasoning }
        },
        now: new Date(),
        terminalWidth: 80,
        isPreview: false
    });

    it("renders preview with high by default", () => {
        const previewContext: RenderContext = { ...createContext(), isPreview: true };
        expect(widget.render({ id: "think", type: "thinking-effort" }, previewContext, DEFAULT_SETTINGS)).toBe("Thinking: high");
    });

    it("cycles bracket styles with keybind b", () => {
        let item: WidgetItem = { id: "think", type: "thinking-effort" };
        const action = widget.getCustomKeybinds().find(k => k.key === "b")?.action ?? "";
        const seen = Array.from({ length: 5 }, () => {
            item = widget.handleEditorAction(action, item)!;
            return widget.render(item, createContext("high"), DEFAULT_SETTINGS);
        });
        expect(seen).toEqual(["(Thinking: high)", "[Thinking: high]", "{Thinking: high}", "<Thinking: high>", "Thinking: high"]);
    });

    it("reports colorsOnlyItsRuns true only when levelColors is enabled", () => {
        const item: WidgetItem = { id: "think", type: "thinking-effort" };
        expect(widget.colorsOnlyItsRuns?.(item)).toBe(false);
        expect(widget.colorsOnlyItsRuns?.({ ...item, metadata: { levelColors: "true" } })).toBe(true);
    });

    it("shows active options in modifierText", () => {
        expect(widget.getEditorDisplay({ id: "think", type: "thinking-effort" }).modifierText).toBeUndefined();
        expect(widget.getEditorDisplay({
            id: "think",
            type: "thinking-effort",
            metadata: { brackets: "<>", levelColors: "true" }
        }).modifierText).toBe("(brackets <>, level colors)");
    });

    it("formats level colors using ANSI codes when level colors is enabled", () => {
        const item: WidgetItem = {
            id: "think",
            type: "thinking-effort",
            metadata: { brackets: "()", levelColors: "true" }
        };
        const highEffort: EffortDisplay = { text: "high", level: "high" };
        const formatted = formatThinkingEffort(item, highEffort, { colorLevel: "truecolor", colorsDisabled: false });

        expect(formatted).toContain("Thinking: ");
        expect(formatted).toContain("high");
        expect(formatted).toContain("\x1b[39m");
    });
});

describe("level colors in a Powerline segment", () => {
    it("go on in the segment's own color and keep its background", () => {
        const settings = {
            ...DEFAULT_SETTINGS,
            lines: [[{ id: "t", type: "thinking-effort" as const, color: "red", backgroundColor: "bgBlue", metadata: { levelColors: "true", brackets: "()", bracketColor: "widget" } }]],
            colorLevel: 1 as const,
            powerline: { ...DEFAULT_SETTINGS.powerline, enabled: true, theme: "custom" },
        };
        const [row] = renderStatusLines(settings, { data: { payload_version: 1, model: { reasoning: "high" } }, isPreview: false, now: new Date(0), terminalWidth: 80 });
        expect(row).toContain("\x1b[31m\x1b[44m(Thinking: \x1b[33mhigh\x1b[31m)");
    });
});

describe("level colors", () => {
    const row = (reasoning: string, metadata: Record<string, string>, override: object = {}) => renderStatusLines(
        { ...DEFAULT_SETTINGS, colorLevel: 1, lines: [[{ id: "t", type: "thinking-effort", metadata: { levelColors: "true", ...metadata } }]], ...override },
        { data: { payload_version: 1, model: { reasoning } }, isPreview: false, now: new Date(0), terminalWidth: 80 }
    )[0];

    it("let no other code of the level or the label through", () => {
        expect(row("high\x1b[8m", {})).not.toContain("\x1b[8m");
        expect(row("high", { label: "Think\x1b[8m " })).not.toContain("\x1b[8m");
    });

    it("stay when the terminal is too simple for the gradient over the row", () => {
        expect(row("high", {}, { overrideForegroundColor: "gradient:hex:FF0000,hex:0000FF" })).toContain("\x1b[33mhigh");
    });
});
