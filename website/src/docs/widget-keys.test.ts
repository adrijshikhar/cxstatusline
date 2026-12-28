import { describe, expect, test } from "bun:test";
import type { WidgetItem, WidgetType } from "../../../src/types/Widget";
import { WIDGET_MANIFEST } from "../../../src/utils/widget-manifest";
import { getWidget } from "../../../src/utils/widgets";
import { renderStatusLines } from "../../../src/utils/renderer";
import { fieldsFor, keysOf, press, restore } from "./widget-keys";
import { sample } from "./sample";
import { DEFAULT_SETTINGS } from "../../../src/types/Settings";

const item = (type: WidgetType, more: Partial<WidgetItem> = {}): WidgetItem => ({ id: "x", type, ...more });
/** Keys that show up only once another option is on. */
const MODES: Partial<WidgetItem>[] = [{}, { metadata: { absolute: "true" } }, { metadata: { display: "progress" } }, { metadata: { display: "slider" } }, { rawValue: true }];
const all = WIDGET_MANIFEST.flatMap(({ type }) => MODES.map((mode) => item(type, mode)));

describe("the keys of a widget in the docs", () => {
  test("every key has a name in plain words, and does something", () => {
    for (const each of all) for (const key of keysOf(each)) {
      expect(key.name, `${each.type} ${key.key} ${key.action}`).not.toBe("");
      if (!fieldsFor(each, key.action).length) expect(press(each, key.action), `${each.type} ${key.action}`).not.toEqual(each);
    }
  });

  test("a switch says that it is on, and off again", () => {
    for (const each of all) for (const { action, key } of keysOf(each)) {
      if (fieldsFor(each, action).length || action === "cycle-number-style") continue;
      const after = keysOf(press(each, action)).find((next) => next.action === action && next.key === key);
      if (!after || keysOf(each).find((k) => k.action === action)!.on) continue;
      expect(after.on, `${each.type} ${action}`).toBe(true);
    }
  });

  test("the same letter does what this widget says, not what another one does", () => {
    expect(fieldsFor(item("git-branch"), "edit-max-width")[0]!.set("10")).toMatchObject({ maxWidth: 10 });
    expect(fieldsFor(item("input-speed"), "edit-window")[0]!.set("30")).toMatchObject({ metadata: { windowSeconds: "30" } });
    const dated = item("weekly-reset-timer", { metadata: { absolute: "true" } });
    expect(keysOf(dated).find(({ key }) => key === "w")!.action).toBe("toggle-weekday");
  });

  test("a field that is emptied leaves nothing behind", () => {
    expect(fieldsFor(item("git-branch", { maxWidth: 10 }), "edit-max-width")[0]!.set("")).toEqual(item("git-branch"));
    expect(fieldsFor(item("current-working-dir", { metadata: { segments: "2" } }), "edit-segments")[0]!.set("")).toEqual(item("current-working-dir"));
  });

  const drawn = (each: WidgetItem) => renderStatusLines({ ...DEFAULT_SETTINGS, colorLevel: 0, lines: [[each]] }, { ...sample(), terminalWidth: 120 }).join("").replace(/\x1b\[[0-9;]*m/g, "");

  test("a label or symbol starts with the usual one, can be none, and can be put back", () => {
    for (const { type } of WIDGET_MANIFEST) for (const action of ["edit-label", "edit-symbol-override"]) {
      if (!keysOf(item(type)).some((key) => key.action === action)) continue;
      const fields = fieldsFor(item(type), action);
      expect(fields.length, type).toBeGreaterThan(0);
      for (const [i, field] of fields.entries()) {
        expect(drawn(item(type)), `${type} ${action}`).toContain(field.value);
        const none = field.set("");
        expect(field.usual, `${type} ${action}`).toBe(true);
        if (field.value) {
          expect(drawn(none), `${type} ${action}`).not.toBe(drawn(item(type)));
          expect(keysOf(none).find((key) => key.action === action)!.on, `${type} ${action}`).toBe(true);
        }
        expect(fieldsFor(none, action)[i]!.clear!(), type).toEqual(item(type));
      }
    }
  });

  test("both symbols of Git Changes can be changed", () => {
    const [added] = fieldsFor(item("git-changes"), "edit-symbol-override");
    const changed = added!.set("+↑");
    expect(drawn(changed)).toBe("(↑42,-10)");
    expect(drawn(fieldsFor(changed, "edit-symbol-override")[1]!.set("-↓"))).toBe("(↑42,↓10)");
  });

  test("a symbol is one character, also when more are pasted", () => {
    expect(fieldsFor(item("git-branch"), "edit-symbol-override")[0]!.set("👩‍💻 abc")).toMatchObject({ character: "👩‍💻" });
    expect(fieldsFor(item("custom-symbol", { customSymbol: "⚡" }), "edit-symbol")[0]!.set("⚡★")).toMatchObject({ customSymbol: "★" });
  });

  test("a label typed like the usual one stays when the usual one changes", () => {
    const typed = fieldsFor(item("context-percentage"), "edit-label")[0]!.set("Ctx Used: ");
    expect(drawn(press(typed, "toggle-inverse"))).toStartWith("Ctx Used: ");
  });

  test("an emoji grows into a longer one", () => {
    const woman = item("git-branch", { character: "👩" });
    expect(fieldsFor(woman, "edit-symbol-override")[0]!.set("👩‍💻")).toMatchObject({ character: "👩‍💻" });
  });

  test("giving up puts back what a key opened, and nothing else", () => {
    const start: [WidgetItem, string, string][] = [
      [item("git-branch", { character: "x", maxWidth: 9 }), "edit-symbol-override", "y"],
      [item("git-branch", { character: "x", maxWidth: 9 }), "edit-max-width", "3"],
      [item("git-changes", { metadata: { symbolDeletions: "↓" } }), "edit-symbol-override", "↑"],
      [item("model"), "edit-label", "AI: "],
      [item("custom-text", { customText: "[PROD]" }), "edit-text", ""],
      // What the fields here would not write themselves, but an imported file may have.
      [item("custom-symbol", { customSymbol: "AB" }), "edit-symbol", "★"],
      [item("custom-command", { refreshMs: 0 }), "edit-refresh", "5000"],
      [item("current-working-dir", { metadata: { fishStyle: "true" } }), "edit-segments", "2"],
    ];
    for (const [before, action, typed] of start) {
      const meanwhile = { ...fieldsFor(before, action)[0]!.set(typed), color: "red" };
      expect(meanwhile, action).not.toEqual({ ...before, color: "red" });
      expect(restore(meanwhile, action, before), action).toEqual({ ...before, color: "red" });
    }
  });

  test("a number that no file can hold is no number", () => {
    expect(fieldsFor(item("git-branch"), "edit-max-width")[0]!.set("9".repeat(400))).toEqual(item("git-branch"));
  });

  test("the kind of bar is off again after the last one", () => {
    let each = item("weekly-usage");
    const seen: boolean[] = [];
    const bars = new Set<string>();
    for (let i = 0; i < 6; i++) {
      each = press(each, "toggle-progress");
      bars.add(drawn(each));
      seen.push(keysOf(each).find(({ action }) => action === "toggle-progress")!.on);
    }
    expect(seen).toEqual([true, true, true, true, true, false]);
    expect(bars.size).toBe(6);
  });

  test("one press hides a widget for its one reason, and the next one shows it again", () => {
    for (const { type } of WIDGET_MANIFEST) {
      const states = getWidget(type)?.getHideableStates?.();
      if (!states) continue;
      expect(states.length, type).toBe(1);
      const [key] = keysOf(item(type)).filter(({ action }) => action === "edit-hide-states");
      expect(key!.name, type).toStartWith("Hide ");
      const hidden = press(item(type), "edit-hide-states");
      expect(hidden, type).toEqual({ ...item(type), metadata: { hide: states[0]!.key } });
      expect(keysOf(hidden).find(({ action }) => action === "edit-hide-states")!.on).toBe(true);
      expect(press(hidden, "edit-hide-states"), type).toEqual(item(type));
    }
  });

  test("hiding for a reason that does not exist is not hiding", () => {
    const imported = item("git-branch", { metadata: { hide: "" } });
    expect(keysOf(imported).find(({ action }) => action === "edit-hide-states")!.on).toBe(false);
    expect(press(imported, "edit-hide-states").metadata).toEqual({ hide: "no-git" });
  });

  test("a number out of range says what is allowed", () => {
    expect(fieldsFor(item("input-speed"), "edit-window")[0]!.problem!("0")).toBeUndefined();
    expect(fieldsFor(item("git-branch"), "edit-max-width")[0]!.problem!("9".repeat(40))).toStartWith("At most");
    const refresh = fieldsFor(item("custom-command"), "edit-refresh")[0]!;
    expect(["", "5", "999", "1000", "86400001"].map((value) => refresh.problem!(value))).toEqual([undefined, "At least 1000", "At least 1000", undefined, "At most 86400000"]);
    expect(fieldsFor(item("input-speed"), "edit-window")[0]!.problem!("3601")).toBe("At most 3600");
    expect(fieldsFor(item("git-branch"), "edit-max-width")[0]!.problem!("0")).toBe("At least 1");
  });

  test("raw value is offered only where the widget has it", () => {
    for (const { type } of WIDGET_MANIFEST) expect(keysOf(item(type)).some(({ key }) => key === "r"), type).toBe(getWidget(type).supportsRawValue());
  });
});
