import { describe, expect, it } from "bun:test";
import { DEFAULT_SETTINGS } from "../../src/types/Settings";
import type { RenderContext } from "../../src/types/RenderContext";
import type { WidgetItem } from "../../src/types/Widget";
import { ThinkingEffortWidget } from "../../src/widgets/ThinkingEffort";
import { formatThinkingEffort, type EffortDisplay } from "../../src/widgets/shared/effort-style";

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
