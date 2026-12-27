import { describe, expect, test } from "bun:test";
import type { WidgetItem, WidgetType } from "../../../src/types/Widget";
import { WIDGET_MANIFEST } from "../../../src/utils/widget-manifest";
import { getWidget } from "../../../src/utils/widgets";
import { fieldFor, keysOf, press } from "./widget-keys";

const item = (type: WidgetType, more: Partial<WidgetItem> = {}): WidgetItem => ({ id: "x", type, ...more });
/** Keys that show up only once another option is on. */
const MODES: Partial<WidgetItem>[] = [{}, { metadata: { absolute: "true" } }, { metadata: { display: "progress" } }, { metadata: { display: "slider" } }, { rawValue: true }];
const all = WIDGET_MANIFEST.flatMap(({ type }) => MODES.map((mode) => item(type, mode)));

describe("the keys of a widget in the docs", () => {
  test("every key has a name in plain words, and does something", () => {
    for (const each of all) for (const key of keysOf(each)) {
      expect(key.name, `${each.type} ${key.key} ${key.action}`).not.toBe("");
      const field = fieldFor(each, key.action);
      if (!field) expect(press(each, key.action), `${each.type} ${key.action}`).not.toEqual(each);
    }
  });

  test("a switch says that it is on, and off again", () => {
    for (const each of all) for (const { action, key } of keysOf(each)) {
      if (fieldFor(each, action) || action === "cycle-number-style") continue;
      const after = keysOf(press(each, action)).find((next) => next.action === action && next.key === key);
      if (!after || keysOf(each).find((k) => k.action === action)!.on) continue;
      expect(after.on, `${each.type} ${action}`).toBe(true);
    }
  });

  test("the same letter does what this widget says, not what another one does", () => {
    expect(fieldFor(item("git-branch"), "edit-max-width")!.set("10")).toMatchObject({ maxWidth: 10 });
    expect(fieldFor(item("input-speed"), "edit-window")!.set("30")).toMatchObject({ metadata: { windowSeconds: "30" } });
    const dated = item("weekly-reset-timer", { metadata: { absolute: "true" } });
    expect(keysOf(dated).find(({ key }) => key === "w")!.action).toBe("toggle-weekday");
  });

  test("a field that is emptied leaves nothing behind", () => {
    expect(fieldFor(item("git-branch", { maxWidth: 10 }), "edit-max-width")!.set("")).toEqual(item("git-branch"));
    expect(fieldFor(item("current-working-dir", { metadata: { segments: "2" } }), "edit-segments")!.set("")).toEqual(item("current-working-dir"));
    expect(fieldFor(item("git-branch", { character: "x" }), "edit-symbol-override")!.set("")).toEqual(item("git-branch"));
  });

  test("hiding uses the widget's own states", () => {
    const field = fieldFor(item("git-branch"), "edit-hide-states")!;
    expect(field.options).toEqual([{ value: "no-git", label: "when not in a git repo" }]);
    expect(field.set("no-git")).toMatchObject({ metadata: { hide: "no-git" } });
    expect(field.set("")).toEqual(item("git-branch"));
  });

  test("raw value is offered only where the widget has it", () => {
    for (const { type } of WIDGET_MANIFEST) expect(keysOf(item(type)).some(({ key }) => key === "r"), type).toBe(getWidget(type).supportsRawValue());
  });
});
