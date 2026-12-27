import { describe, expect, test } from "bun:test";
import { DEFAULT_SETTINGS } from "../../../src/types/Settings";
import { FLEX_MARKER } from "../../../src/native/sgr";
import { getPowerlineThemes } from "../../../src/utils/colors";
import { renderStatusLines } from "../../../src/utils/renderer";
import { fit, partsOf, type Part } from "./codex-rows";
import { sample } from "./sample";
import { withTheme } from "./your-footer";

const textOf = (parts: readonly Part[]) => parts.map((part) => (part === "spacer" ? "<->" : part.runs.map(({ text }) => text).join(""))).join("");
const cut = (row: string, columns: number) => textOf(fit(partsOf(row), columns));
const plain = (row: string) => row.replace(/\x1b\[[0-9;]*m/g, "").replace(/\x1b\]8;.*?(?:\x1b\\|\x07)/g, "").replaceAll(FLEX_MARKER, "<->");

test("a page with enough room shows exactly the renderer's text, for the default layout and every theme", () => {
  for (const settings of [DEFAULT_SETTINGS, ...getPowerlineThemes().map((theme) => withTheme(DEFAULT_SETTINGS, theme))]) {
    for (const row of renderStatusLines(settings, sample())) expect(cut(row, 500)).toBe(plain(row));
  }
});

// Each expected text is what Codex 0.180.0 had on its screen, which keeps two columns for its margin.
describe("a row that is too long ends as in Codex", () => {
  test("a row without Powerline is one text, cut after a whole word", () => {
    expect(cut("Model: GPT-5.6 Terra | Weekly Reset: 2d 7hr 33m | Context: [█░░░░░░░░░░░░░░░] 19k/258k (7%) | ⎇ main", 78))
      .toBe("Model: GPT-5.6 Terra | Weekly Reset: 2d 7hr 33m | Context: [█░░░░░░░░░░░░░░░]…");
    expect(cut("Mem: 6.5G/16.0G | Session: Mock title | Session ID: 01a2b799-67b9-7c71-91ff-b847f151336e | SB: ●", 78))
      .toBe("Mem: 6.5G/16.0G | Session: Mock title | Session ID: 01a2b799-67b9-7c71-91ff-… ");
  });

  test("a Powerline row keeps its first segments whole, and its last arrow", () => {
    const first = `\x1b[46mModel: GPT-5.6 Terra\x1b[44m\uE0B0Thinking: high\x1b[45m\uE0B0⎇ main\x1b[42m\uE0B0(+0,-0)\x1b[49m\uE0B0${FLEX_MARKER}\x1b[43mv0.180.0\x1b[49m\uE0B0`;
    expect(cut(first, 58)).toBe("Model: GPT-5.6 Terra\uE0B0Thinking: high\uE0B0⎇ main\uE0B0(+0,-0)\uE0B0<->v0.18…\uE0B0");
    const second = "\x1b[46mContext: [█░░░░░░░░░░░░░░░] 19k/258k (7%)\x1b[44m\uE0B0Total: 19.3k\x1b[45m\uE0B0Cache Hit: 64.5%\x1b[49m\uE0B0";
    expect(cut(second, 58)).toBe("Context: [█░░░░░░░░░░░░░░░] 19k/258k (7%)\uE0B0Total: 19.3k\uE0B0C…\uE0B0");
  });

  test("what stands at the right edge keeps at least its ellipsis", () => {
    expect(cut(`Model: GPT-5.6 Terra | Context: [█░░░░░░░░░░░░░░░] 19k/258k (7%)${FLEX_MARKER}Session: Mock title | v0.180.0`, 58))
      .toBe("Model: GPT-5.6 Terra | Context: [█░░░░░░░░░░░░░░░] …     <->…");
  });

  test("more segments than columns: the last ones go", () => {
    expect(cut("\x1b[41mAA\x1b[42mBB\x1b[43mCC\x1b[0m", 2)).toBe("……");
  });

  test("wide characters count twice, and nothing is wider than the room", () => {
    expect(cut("⚡⚡⚡⚡", 5)).toBe("⚡⚡…");
    expect(cut("⚡⚡⚡⚡", 6)).toBe("⚡⚡… ");
    for (let columns = 1; columns < 60; columns++) expect(Bun.stringWidth(cut("Model: GPT-5.6 Terra | ⚡ | ⎇ feat/live-docs", columns))).toBeLessThanOrEqual(columns);
  });
});

test("the pieces keep their colours, and an ellipsis takes the one before it", () => {
  const [part] = fit(partsOf("\x1b[38;2;1;2;3mModel: \x1b[31mGPT-5.6 Terra\x1b[0m"), 10);
  expect(part).toEqual({ runs: [{ text: "Model: ", style: { fg: "#010203" } }, { text: "…  ", style: { fg: "red" } }] });
  const [inside] = fit(partsOf("\x1b[32mModel: GPT-5.6 Terra\x1b[31m | Version\x1b[0m"), 12);
  expect(inside).toEqual({ runs: [{ text: "Model: GPT-", style: { fg: "green" } }, { text: "…", style: { fg: "green" } }] });
});

test("a link keeps its text and loses its address", () => {
  expect(cut("\x1b]8;;vscode://file/shop\x1b\\shop\x1b]8;;\x1b\\", 20)).toBe("shop");
});
