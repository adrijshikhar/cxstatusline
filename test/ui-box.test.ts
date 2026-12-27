import { describe, expect, test } from "bun:test";
import { renderBox, renderHeader } from "../src/ui/box";
import { formatChecks } from "../src/commands/doctor-format";

describe("UI Box & Cards", () => {
  test("renderBox draws rounded borders and fits content", () => {
    const card = renderBox(["Hello world", "Line 2"]);
    expect(card).toContain("╭");
    expect(card).toContain("╰");
    expect(card).toContain("Hello world");
    expect(card).toContain("Line 2");
  });

  test("renderHeader renders title, subtitle and badge", () => {
    const header = renderHeader("Test Title", "Test Subtitle", "v1.0.0");
    expect(header).toContain("Test Title");
    expect(header).toContain("Test Subtitle");
    expect(header).toContain("v1.0.0");
  });
});

describe("Doctor formatter", () => {
  test("formatChecks marks each level and puts the fix on a line of its own", () => {
    const out = formatChecks([
      { level: "ok", text: "Codex 0.180.0" },
      { level: "note", text: "a note" },
      { level: "warn", text: "a warning", fix: "do this" },
      { level: "bad", text: "broken\nover two lines", fix: "do that" },
    ]);
    expect(out).toContain("cxstatusline doctor");
    expect(out).toContain("✔ Codex 0.180.0\n");
    expect(out).toContain("ℹ a note\n");
    expect(out).toContain("▲ a warning\n      do this\n");
    expect(out).toContain("✖ broken\n      over two lines\n      do that\n");
    expect(out).toContain("1 issue detected");
  });

  test("formatChecks sums up warnings, and calls a setup with notes healthy", () => {
    expect(formatChecks([{ level: "warn", text: "w", fix: "f" }])).toContain("1 warning");
    expect(formatChecks([{ level: "note", text: "n" }])).toContain("All systems operational");
  });

});
