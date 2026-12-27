import { describe, expect, it } from "bun:test";
import { FLEX_MARKER, parseSgr } from "../../src/native/sgr";
import { getColorAnsiCode } from "../../src/utils/colors";

const NAMES = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];
const BRIGHT = ["brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite"];

/** The hex COLOR_MAP draws a colour with at truecolor. */
function mapHex(name: string): string {
  const [r, g, b] = getColorAnsiCode(name, "truecolor").slice(7, -1).split(";").map(Number);
  return "#" + [r!, g!, b!].map((value) => value.toString(16).padStart(2, "0")).join("");
}

const styleOf = (codes: string) => parseSgr(`\x1b[${codes}mx`)[0]!.style;

describe("parseSgr", () => {
  it("names the eight basic colours", () => {
    NAMES.forEach((name, index) => {
      expect(styleOf(String(30 + index))).toEqual({ fg: name });
      expect(styleOf(String(40 + index))).toEqual({ bg: name });
    });
  });

  it("uses COLOR_MAP's hex values for the bright colours", () => {
    BRIGHT.forEach((name, index) => {
      expect(styleOf(String(90 + index))).toEqual({ fg: mapHex(name) });
      expect(styleOf(String(100 + index))).toEqual({ bg: mapHex(name) });
    });
  });

  it("converts the 256-colour palette", () => {
    expect(styleOf("38;5;1")).toEqual({ fg: "red" });
    expect(styleOf("48;5;9")).toEqual({ bg: mapHex("brightRed") });
    expect(styleOf("38;5;16")).toEqual({ fg: "#000000" });
    expect(styleOf("38;5;110")).toEqual({ fg: "#87afd7" });
    expect(styleOf("48;5;231")).toEqual({ bg: "#ffffff" });
    expect(styleOf("38;5;232")).toEqual({ fg: "#080808" });
    expect(styleOf("38;5;255")).toEqual({ fg: "#eeeeee" });
  });

  it("reads 24-bit colours without taking their numbers for codes", () => {
    expect(styleOf("38;2;1;2;3")).toEqual({ fg: "#010203" });
    expect(styleOf("48;2;94;129;172;1")).toEqual({ bg: "#5e81ac", bold: true });
    expect(styleOf("58;5;1")).toEqual({});
  });

  it("sets and clears attributes", () => {
    expect(styleOf("1;2;3;4")).toEqual({ bold: true, dim: true, italic: true, underline: true });
    expect(styleOf("1;2;22")).toEqual({});
    expect(styleOf("3;23;4;24")).toEqual({});
    expect(styleOf("31;39;41;49")).toEqual({});
    expect(styleOf("1;31;41;0")).toEqual({});
    expect(parseSgr("\x1b[31ma\x1b[mb").map((run) => run.style)).toEqual([{ fg: "red" }, {}]);
  });

  it("merges equal neighbours", () => {
    expect(parseSgr("\x1b[31ma\x1b[31mb\x1b[32mc")).toEqual([
      { text: "ab", style: { fg: "red" } },
      { text: "c", style: { fg: "green" } },
    ]);
  });

  it("drops other escapes and control characters and keeps the flex marker", () => {
    const line = `a\x1b]8;;https://x\x07b\x1b]8;;\x07\x1b[2K\r\n\x07\x9f${FLEX_MARKER}c`;
    expect(parseSgr(line)).toEqual([{ text: `ab${FLEX_MARKER}c`, style: {} }]);
  });

  it("does not let a marker inside a colour code through", () => {
    expect(parseSgr(`a\x1b[31${FLEX_MARKER}mb`)).toEqual([{ text: "ab", style: {} }]);
  });

  it("replaces a lone surrogate, which Codex cannot read", () => {
    expect(parseSgr("a\ud800b😀")[0]!.text).toBe("a\ufffdb😀");
  });

  it("does not throw on an unfinished code", () => {
    for (const tail of ["\x1b", "\x1b[", "\x1b[38;5", "\x9b3"]) {
      expect(parseSgr(`ok${tail}`)).toEqual([{ text: "ok", style: {} }]);
    }
    expect(styleOf("38;5")).toEqual({});
    expect(styleOf("38;2;1")).toEqual({});
  });
});
