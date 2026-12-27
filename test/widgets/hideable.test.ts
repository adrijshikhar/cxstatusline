import { describe, expect, test } from "bun:test";
import type { HideableState, WidgetItem } from "../../src/types/Widget";
import {
  getHideModifierText,
  isHideStateEnabled,
  NO_GIT_HIDEABLE_STATE,
  parseHideStates,
  ZERO_HIDEABLE_STATE,
} from "../../src/widgets/shared/hideable";

describe("hideable states helper", () => {
  test("parseHideStates splits at commas and drops blanks", () => {
    expect(parseHideStates(undefined)).toEqual([]);
    expect(parseHideStates("")).toEqual([]);
    expect(parseHideStates(" , a, , b , ")).toEqual(["a", "b"]);
  });

  describe("isHideStateEnabled", () => {
    const defaultOnState: HideableState = { key: "zero", label: "when zero", defaultEnabled: true };
    const defaultOffState: HideableState = { key: "no-git", label: "when not in a git repo" };

    test("returns declared defaultEnabled when metadata.hide is absent", () => {
      const item: WidgetItem = { id: "1", type: "git-branch" };
      expect(isHideStateEnabled(item, defaultOnState)).toBe(true);
      expect(isHideStateEnabled(item, defaultOffState)).toBe(false);
    });

    test("metadata.hide list is authoritative when present", () => {
      const itemWithNoGit: WidgetItem = { id: "1", type: "git-branch", metadata: { hide: "no-git" } };
      expect(isHideStateEnabled(itemWithNoGit, defaultOffState)).toBe(true);
      expect(isHideStateEnabled(itemWithNoGit, defaultOnState)).toBe(false);

      const itemWithBoth: WidgetItem = { id: "1", type: "git-branch", metadata: { hide: "no-git,zero" } };
      expect(isHideStateEnabled(itemWithBoth, defaultOffState)).toBe(true);
      expect(isHideStateEnabled(itemWithBoth, defaultOnState)).toBe(true);
    });

    test("explicitly empty list disables a defaultEnabled state", () => {
      const itemWithEmpty: WidgetItem = { id: "1", type: "git-branch", metadata: { hide: "" } };
      expect(isHideStateEnabled(itemWithEmpty, defaultOnState)).toBe(false);
      expect(isHideStateEnabled(itemWithEmpty, defaultOffState)).toBe(false);
    });

    test("accepts string keys", () => {
      const item: WidgetItem = { id: "1", type: "git-branch", metadata: { hide: "no-git" } };
      expect(isHideStateEnabled(item, "no-git")).toBe(true);
      expect(isHideStateEnabled(item, "zero")).toBe(false);
    });
  });

  test("getHideModifierText returns formatted modifier text or undefined", () => {
    const states = [NO_GIT_HIDEABLE_STATE, ZERO_HIDEABLE_STATE];
    const item: WidgetItem = { id: "1", type: "git-branch" };
    expect(getHideModifierText({ ...item, metadata: { hide: "no-git" } }, states)).toBe("(hide: no-git)");
    expect(getHideModifierText(item, states)).toBeUndefined();
  });
});
