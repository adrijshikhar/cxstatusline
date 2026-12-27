import { describe, expect, test } from "bun:test";
import type { WidgetItem, WidgetType } from "../../../src/types/Widget";
import { WIDGET_MANIFEST } from "../../../src/utils/widget-manifest";
import { getWidget } from "../../../src/utils/widgets";
import { renderStatusLines } from "../../../src/utils/renderer";
import { fieldsFor, keysOf, press } from "./widget-keys";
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
        if (field.usual) expect(drawn(none), `${type} ${action}`).not.toBe(drawn(item(type)));
        expect(fieldsFor(none, action)[i]!.set(field.usual!), type).toEqual(item(type));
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

  test("a number that no file can hold is no number", () => {
    expect(fieldsFor(item("git-branch"), "edit-max-width")[0]!.set("9".repeat(400))).toEqual(item("git-branch"));
  });

  test("the kind of bar is off again after the last one", () => {
    let each = item("weekly-usage");
    const seen: boolean[] = [];
    do { each = press(each, "toggle-progress"); seen.push(keysOf(each).find(({ action }) => action === "toggle-progress")!.on); } while (seen.at(-1) && seen.length < 12);
    expect(seen.length).toBeLessThan(12);
    expect(seen.slice(0, -1).every(Boolean)).toBe(true);
  });

  test("hiding uses the widget's own states", () => {
    const field = fieldsFor(item("git-branch"), "edit-hide-states")[0]!;
    expect(field.options).toEqual([{ value: "no-git", label: "when not in a git repo" }]);
    expect(field.set("no-git")).toMatchObject({ metadata: { hide: "no-git" } });
    expect(field.set("")).toEqual(item("git-branch"));
  });

  test("raw value is offered only where the widget has it", () => {
    for (const { type } of WIDGET_MANIFEST) expect(keysOf(item(type)).some(({ key }) => key === "r"), type).toBe(getWidget(type).supportsRawValue());
  });
});
