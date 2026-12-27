import { expect, test } from "bun:test";
import { DEFAULT_SETTINGS } from "../../../src/types/Settings";
import { getPowerlineThemes } from "../../../src/utils/colors";
import { renderStatusLines } from "../../../src/utils/renderer";
import { runsOf } from "./ansi";
import { sample } from "./sample";
import { withTheme } from "./your-footer";

const plain = (row: string) => row.replace(/\x1b\[[0-9;]*m/g, "").replace(/\x1b\]8;.*?(?:\x1b\\|\x07)/g, "");

test("the page shows exactly the renderer's text, for the default layout and every theme", () => {
  for (const settings of [DEFAULT_SETTINGS, ...getPowerlineThemes().map((theme) => withTheme(DEFAULT_SETTINGS, theme))]) {
    for (const row of renderStatusLines(settings, sample())) {
      const text = runsOf(row).map((run) => run.text).join("");
      expect(text).toBe(plain(row));
      expect(text).not.toContain("\x1b");
    }
  }
});

test("colours, bold and dim are read, and end where the renderer ends them", () => {
  expect(runsOf("\x1b[1;38;2;1;2;3mA\x1b[22;39mB\x1b[48;5;196;2mC\x1b[0mD")).toEqual([
    { text: "A", color: "rgb(1 2 3)", bold: true }, { text: "B" }, { text: "C", background: "rgb(255 0 0)", dim: true }, { text: "D" },
  ]);
});

test("a link keeps its text and loses its address", () => {
  expect(runsOf("\x1b]8;;vscode://file/shop\x1b\\shop\x1b]8;;\x1b\\")).toEqual([{ text: "shop" }]);
});
