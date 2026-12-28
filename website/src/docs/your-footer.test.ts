import { describe, expect, test } from "bun:test";
import { DEFAULT_SETTINGS, SettingsSchema, type Settings } from "../../../src/types/Settings";
import { find, fresh, move, place, remove, replace, withTheme, changedRow, changedWidget, widgetsOf } from "./your-footer";

const settings = (...rows: string[][]): Settings => SettingsSchema.parse({
  lines: rows.map((row, r) => row.map((type, i) => ({ id: `${r}${i}${type}`, type }))),
});
const types = ({ lines }: Settings) => lines.map((row) => row.map(({ type }) => type));

describe("the one footer of the docs", () => {
  test("a widget goes to the end of the chosen row, with a separator before it", () => {
    const next = place(settings(["model"]), { id: "b", type: "git-branch" }, 0);
    expect(types(next)).toEqual([["model", "separator", "git-branch"]]);
    expect(types(place(next, { id: "c", type: "version" }, 2))).toEqual([["model", "separator", "git-branch"], [], ["version"]]);
  });

  test("the chosen row counts even when the rows before it are empty", () => {
    expect(types(place(settings([]), { id: "c", type: "version" }, 1))).toEqual([[], ["version"]]);
  });

  test("putting a widget into another row moves it", () => {
    const next = place(settings(["model", "separator", "git-branch"]), { id: "02git-branch", type: "git-branch" }, 1);
    expect(types(next)).toEqual([["model"], ["git-branch"]]);
  });

  test("moving in the same row counts from what is left", () => {
    const start = settings(["model", "separator", "git-branch", "separator", "version"]);
    expect(types(move(start, "00model", 0, 3))).toEqual([["git-branch", "separator", "version", "separator", "model"]]);
    expect(types(move(start, "04version", 0, 0))).toEqual([["version", "separator", "model", "separator", "git-branch"]]);
    expect(move(start, "00model", 0, 1)).toEqual(start);
  });

  test("a removed widget takes its separator with it", () => {
    const start = settings(["model", "separator", "git-branch", "separator", "version"]);
    expect(types(remove(start, "00model"))).toEqual([["git-branch", "separator", "version"]]);
    expect(types(remove(start, "02git-branch"))).toEqual([["model", "separator", "version"]]);
    expect(types(remove(settings(["model"]), "00model"))).toEqual([[]]);
  });

  test("a flex separator and other separators of the user's own stay where they are", () => {
    const start = settings(["model", "flex-separator", "git-branch", "separator", "version"]);
    expect(types(remove(start, "04version"))).toEqual([["model", "flex-separator", "git-branch"]]);
    expect(types(place(start, { id: "n", type: "session-name" }, 0))[0]).toEqual(["model", "flex-separator", "git-branch", "separator", "version", "separator", "session-name"]);
  });

  test("the changed row is where a widget came to, not where it left", () => {
    const start = settings(["model"], ["version"], []);
    expect(changedRow(start, move(start, "00model", 1, 0))).toBe(1);
    expect(changedRow(start, replace(start, { ...start.lines[1]![0]!, rawValue: true }))).toBe(1);
    expect(changedRow(settings(["model", "version"], ["git-branch"]), remove(settings(["model", "version"], ["git-branch"]), "00model"))).toBe(0);
    expect(changedRow(start, start)).toBeUndefined();
  });

  test("a row without widgets is empty, whatever stood between them", () => {
    expect(types(remove(settings(["flex-separator", "model"]), "01model"))).toEqual([[]]);
  });

  test("an imported id beyond every number does not take over a new widget", () => {
    const start = settings(["model"]);
    start.lines[0]![0]!.id = "99999999999999999999";
    expect(types(place(start, fresh(start, "version"), 0))).toEqual([["model", "separator", "version"]]);
  });

  test("taking off a theme that is not on changes nothing", () => {
    const own = { ...settings(["model"]), defaultPadding: " " };
    expect(withTheme(own, "")).toBe(own);
  });

  test("the next theme keeps the padding", () => {
    const own = { ...withTheme(settings(["model"]), "nord"), defaultPadding: "  " };
    expect(withTheme(own, "dracula")).toMatchObject({ defaultPadding: "  ", powerline: { theme: "dracula" } });
  });

  test("nothing changes the settings it was given, and every result is valid", () => {
    const before = structuredClone(DEFAULT_SETTINGS);
    const id = widgetsOf(DEFAULT_SETTINGS.lines[0]!)[0]!.id;
    for (const next of [remove(DEFAULT_SETTINGS, id), move(DEFAULT_SETTINGS, id, 2, 0), withTheme(DEFAULT_SETTINGS, "nord"), replace(DEFAULT_SETTINGS, { ...find(DEFAULT_SETTINGS, id)!.item, rawValue: true })]) {
      expect(SettingsSchema.safeParse(next).success).toBe(true);
      expect(new Set(next.lines.flat().map((item) => item.id)).size).toBe(next.lines.flat().length);
    }
    expect(DEFAULT_SETTINGS).toEqual(before);
  });

  test("a new widget and its separator get ids of their own", () => {
    const next = place(DEFAULT_SETTINGS, fresh(DEFAULT_SETTINGS, "git-root-dir"), 1);
    expect(new Set(next.lines.flat().map((item) => item.id)).size).toBe(next.lines.flat().length);
    expect(widgetsOf(next.lines[1]!).at(-1)!.type).toBe("git-root-dir");
  });

  test("a theme can be taken off again", () => {
    expect(withTheme(settings(["model"]), "nord").powerline).toMatchObject({ enabled: true, theme: "nord" });
    const off = withTheme(withTheme(settings(["model"]), "nord"), "");
    expect(off).toEqual({ ...settings(["model"]), powerline: { ...settings(["model"]).powerline, theme: "nord" } });
  });
});

describe("the widget that changed last", () => {
  const start = settings(["model", "separator", "git-branch", "separator", "version"], ["context-bar"]);

  test("a new one, one with other options, and a moved one", () => {
    expect(changedWidget(start, place(start, { id: "n", type: "version" }, 1))).toEqual({ widget: "n" });
    expect(changedWidget(start, replace(start, { id: "02git-branch", type: "git-branch", rawValue: true }))).toEqual({ widget: "02git-branch" });
    expect(changedWidget(start, move(start, "00model", 1, 0))).toEqual({ widget: "00model" });
    expect(changedWidget(start, move(start, "00model", 0, 3))).toEqual({ widget: "00model" });
    expect(changedWidget(start, move(start, "04version", 0, 0))).toEqual({ widget: "04version" });
  });

  test("none after a removal, and no news when only the theme changes", () => {
    expect(changedWidget(start, remove(start, "00model"))).toEqual({ widget: undefined });
    expect(changedWidget(start, withTheme(start, "nord"))).toBeUndefined();
  });
});
