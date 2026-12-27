import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { FLEX_MARKER, LIMITS, toTree, withinLimits, type UiNode } from "../../src/native/tree";
import type { BackgroundSource, RenderContext } from "../../src/types/RenderContext";
import { DEFAULT_SETTINGS, type Settings } from "../../src/types/Settings";
import type { WidgetItem, WidgetType } from "../../src/types/Widget";
import { parseSgr } from "../../src/native/sgr";
import { applyLineGradient, getVisibleText, getVisibleWidth } from "../../src/utils/ansi";
import { COLOR_MAP, getColorAnsiCode, POWERLINE_THEMES } from "../../src/utils/colors";
import { parseGradientSpec } from "../../src/utils/gradient";
import { renderStatusLines } from "../../src/utils/renderer";
import { WIDGET_MANIFEST } from "../../src/utils/widget-manifest";
import { tmpEnv } from "../helpers";

type Element = Exclude<UiNode, string>;

const col = (...children: UiNode[]): UiNode => ({ type: "col", props: { gap: 0 }, children });
const row = (...children: UiNode[]): UiNode => ({ type: "row", props: { gap: 0 }, children });
const block = (...children: UiNode[]): UiNode => ({ type: "text", props: { maxLines: 1 }, children });
const span = (text: string, props: Record<string, unknown> = {}): UiNode =>
  ({ type: "text", props: { preserveWhitespace: true, ...props }, children: [text] });

function walk(node: UiNode, visit: (node: UiNode) => void): void {
  visit(node);
  if (typeof node !== "string") for (const child of node.children ?? []) walk(child, visit);
}

const elements = (tree: UiNode): Element[] => {
  const found: Element[] = [];
  walk(tree, (node) => { if (typeof node !== "string") found.push(node); });
  return found;
};
const textOf = (node: UiNode): string => {
  let text = "";
  walk(node, (child) => { if (typeof child === "string") text += child; });
  return text;
};
const rowsOf = (tree: UiNode): UiNode[] => [...((tree as Element).children ?? [])];
const colorsOf = (tree: UiNode): Set<unknown> =>
  new Set(elements(tree).flatMap((node) => [node.props?.color, node.props?.background]).filter(Boolean));

const HEX_OR_NAME = /^(black|red|green|yellow|blue|magenta|cyan|white|#[0-9a-f]{6})$/;
const isColor = (value: unknown) => typeof value === "string" && HEX_OR_NAME.test(value);
const PROPS: Record<string, Record<string, (value: unknown) => boolean>> = {
  text: {
    color: isColor,
    weight: (value) => value === "bold",
    italic: (value) => value === true,
    underline: (value) => value === true,
    preserveWhitespace: (value) => value === true,
    maxLines: (value) => Number.isInteger(value) && (value as number) >= 1,
  },
  row: { gap: (value) => value === 0, background: isColor },
  col: { gap: (value) => value === 0 },
};

function problems(tree: UiNode): string[] {
  const found: string[] = [];
  for (const node of elements(tree)) {
    const keys = Object.keys(node);
    if (node.type === "spacer") {
      if (keys.join() !== "type") found.push(`spacer with ${keys.join()}`);
      continue;
    }
    if (!node.children) found.push(`${node.type} without children`);
    if (keys.some((key) => !["type", "props", "children"].includes(key))) found.push(keys.join());
    if (node.type !== "text" && node.props?.gap !== 0) found.push(`${node.type} without gap`);
    for (const [key, value] of Object.entries(node.props ?? {})) {
      if (!PROPS[node.type]?.[key]?.(value)) found.push(`${node.type}.${key}=${String(value)}`);
    }
  }
  return found;
}

/** `count` characters of one gradient across one row. */
const gradientRow = (count: number, level: "ansi256" | "truecolor") =>
  applyLineGradient("x".repeat(count), parseGradientSpec("gradient:rainbow")!, level);

describe("toTree", () => {
  it("draws a line as a row in a column", () => {
    expect(toTree(["hi"])).toEqual(col(row(block(span("hi")))));
  });

  it("keeps neighbours without a background in one text", () => {
    expect(toTree(["\x1b[31ma\x1b[1;32mb\x1b[0m\x1b[3;4mc"])).toEqual(col(row(block(
      span("a", { color: "red" }),
      span("b", { color: "green", weight: "bold" }),
      span("c", { italic: true, underline: true }),
    ))));
  });

  it("puts a background in a nested row that neighbours share", () => {
    expect(toTree(["a\x1b[48;2;94;129;172mb\x1b[31mc\x1b[0md"])).toEqual(col(row(
      block(span("a")),
      { type: "row", props: { gap: 0, background: "#5e81ac" }, children: [block(span("b"), span("c", { color: "red" }))] },
      block(span("d")),
    )));
  });

  it("keeps leading, trailing and double spaces", () => {
    expect(toTree(["  a  b "])).toEqual(col(row(block(span("  a  b ")))));
  });

  it("turns the flex marker into a spacer", () => {
    expect(toTree([`a${FLEX_MARKER}b`, FLEX_MARKER])).toEqual(col(
      row(block(span("a")), { type: "spacer" }, block(span("b"))),
      row({ type: "spacer" }),
    ));
  });

  it("greys dim text, and mixes a dim colour halfway to grey", () => {
    expect(toTree(["\x1b[2ma\x1b[31mb"])).toEqual(col(row(block(
      span("a", { color: "#808080" }),
      span("b", { color: "#a64040" }),
    ))));
  });

  /** One foreground per character, so every character is a run of its own. */
  const painted = (characters: readonly string[]) =>
    characters.map((character, index) => `\x1b[38;2;${index % 256};0;0m${character}`).join("");
  const spansOf = (tree: UiNode) => elements(tree).filter((node) => node.props?.preserveWhitespace);

  it("leaves a gradient that fits as it is", () => {
    expect(spansOf(toTree([painted([..."abcdefghijklmnopqrstuvwxyz"])]))).toHaveLength(26);
  });

  // Rows are chosen so that each step is the first whose tree has at most 256 nodes.
  for (const [rows, pieces] of [[1, 12], [12, 6], [24, 3], [40, 1]] as const) {
    it(`reduces a gradient to ${pieces} pieces a stretch when that is the first step that fits`, () => {
      const line = painted([..."x".repeat(200)]);
      const tree = toTree(Array.from({ length: rows }, () => line));
      expect(withinLimits(tree)).toBe(true);
      expect(rowsOf(tree).map((each) => spansOf(each).length)).toEqual(Array(rows).fill(pieces));
      expect(rowsOf(tree).map(textOf)).toEqual(Array(rows).fill("x".repeat(200)));
    });
  }

  it("keeps the two end colours of a reduced gradient", () => {
    const spans = spansOf(toTree([painted([..."x".repeat(200)])]));
    expect(spans[0]!.props!.color).toBe("#000000");
    expect(spans.at(-1)!.props!.color).toBe("#c70000");
  });

  it("reduces runs of several characters into pieces of equal width", () => {
    const line = Array.from({ length: 150 }, (_, index) => `\x1b[38;2;${index};0;0m${index < 30 ? "漢漢" : "abcd"}`).join("");
    const widths = spansOf(toTree([line])).map((node) => getVisibleWidth(textOf(node)));
    expect(widths).toHaveLength(12);
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(2);
  });

  it("ends a stretch at a background, a style or a spacer", () => {
    const part = painted([..."x".repeat(50)]);
    const tree = toTree([`${part}\x1b[41m${part}\x1b[1m${part}${FLEX_MARKER}${part}`]);
    expect(spansOf(tree)).toHaveLength(48);
  });

  it("does not split a grapheme when reducing a gradient", () => {
    const points = [..."👨‍👩‍👧e\u0301🇮🇳".repeat(20)];
    const tree = toTree([painted(points)]);
    const segmenter = new Intl.Segmenter();
    const split = (text: string) => [...segmenter.segment(text)].map((part) => part.segment);
    expect(spansOf(tree)).toHaveLength(12);
    expect(spansOf(tree).flatMap((node) => split(textOf(node)))).toEqual(split(points.join("")));
  });

  it("mixes every named colour from COLOR_MAP's value", () => {
    const names = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];
    names.forEach((name, index) => {
      const hex = getColorAnsiCode(name, "truecolor").slice(7, -1).split(";")
        .map((value) => Math.round((Number(value) + 0x80) / 2).toString(16).padStart(2, "0")).join("");
      expect(toTree([`\x1b[2;${30 + index}mx`])).toEqual(col(row(block(span("x", { color: `#${hex}` })))));
    });
  });

  for (const level of ["ansi256", "truecolor"] as const) {
    it(`a full-line gradient on three rows of 100 characters is within limits and keeps more than one colour, ${level}`, () => {
      const lines = [gradientRow(100, level), gradientRow(100, level), gradientRow(100, level)];
      const tree = toTree(lines);
      expect(withinLimits(tree)).toBe(true);
      expect(colorsOf(tree).size).toBeGreaterThan(1);
      expect(rowsOf(tree).map(textOf)).toEqual(lines.map(getVisibleText));
    });
  }

  it("falls back to plain text", () => {
    // A new background for every word, so no step can merge them.
    const words = Array.from({ length: 300 }, (_, index) => `\x1b[1;48;2;0;0;${index % 2};38;2;${index % 256};1;1mword${index} `);
    const tree = toTree([words.join("")]);
    expect(withinLimits(tree)).toBe(true);
    expect(textOf(tree)).toBe(getVisibleText(words.join("")));
    expect(colorsOf(tree).size).toBe(0);
  });

  it("cuts text that is too long", () => {
    const tree = toTree(["a".repeat(20_000), "é".repeat(20_000), '"\\'.repeat(10_000)]);
    expect(withinLimits(tree)).toBe(true);
    expect(rowsOf(tree)).toHaveLength(3);
    for (const line of rowsOf(tree)) {
      expect(textOf(line).endsWith("…")).toBe(true);
      expect(textOf(line).length).toBeGreaterThan(2_000);
    }
  });

  it("cuts between graphemes", () => {
    const family = "👨‍👩‍👧";
    const text = textOf(toTree([family.repeat(2_000)]));
    expect(text).toBe(family.repeat((text.length - 1) / family.length) + "…");
  });

  it("stays within limits when there are too many spacers or lines", () => {
    for (const lines of [[`a${FLEX_MARKER}`.repeat(500)], Array.from({ length: 500 }, () => "a")]) {
      const tree = toTree(lines);
      expect(withinLimits(tree)).toBe(true);
      expect(textOf(tree)).toContain("a");
    }
  });
});

describe("withinLimits", () => {
  const nested = (depth: number): UiNode => (depth === 0 ? "x" : col(nested(depth - 1)));

  it("counts nodes, depth and bytes as Codex does", () => {
    expect(withinLimits(col(...Array<string>(LIMITS.nodes - 1).fill("")))).toBe(true);
    expect(withinLimits(col(...Array<string>(LIMITS.nodes).fill("")))).toBe(false);
    expect(withinLimits(nested(LIMITS.depth))).toBe(true);
    expect(withinLimits(nested(LIMITS.depth + 1))).toBe(false);
    expect(withinLimits("é".repeat(LIMITS.textBytes / 2))).toBe(true);
    expect(withinLimits("é".repeat(LIMITS.textBytes / 2 + 1))).toBe(false);
    const wide = { type: "col", props: { gap: 0, pad: "x".repeat(LIMITS.jsonBytes) }, children: [] } as const;
    expect(withinLimits(wide)).toBe(false);
  });
});

describe("toTree over a Powerline footer with a full-line gradient", () => {
  const footer = (widgets: number, colorLevel: 2 | 3) => renderStatusLines({
    ...DEFAULT_SETTINGS,
    lines: Array.from({ length: 3 }, () => Array.from({ length: widgets }, (_, index): WidgetItem =>
      ({ id: String(index), type: "custom-text", customText: `widget ${index} `.padEnd(Math.floor(92 / widgets), "x") }))),
    colorLevel,
    overrideForegroundColor: "gradient:rainbow",
    powerline: { ...DEFAULT_SETTINGS.powerline, enabled: true, theme: "nord-aurora" },
  }, { data: { payload_version: 1 }, now: new Date(0), terminalWidth: 112, isPreview: false, flexMarker: FLEX_MARKER });

  for (const widgets of [4, 6]) {
    for (const colorLevel of [2, 3] as const) {
      it(`keeps the theme's backgrounds and some foreground, ${widgets} widgets at level ${colorLevel}`, () => {
        const rows = footer(widgets, colorLevel);
        const backgrounds = new Set(rows.flatMap(parseSgr).map((run) => run.style.bg).filter(Boolean));
        const tree = toTree(rows);
        const kept = new Set(elements(tree).map((node) => node.props?.background).filter(Boolean));
        expect(backgrounds.size).toBe(Math.min(widgets, 5));
        expect(kept).toEqual(backgrounds);
        expect(elements(tree).some((node) => node.props?.color && /[a-z]/.test(textOf(node)))).toBe(true);
        expect(rowsOf(tree).map(textOf)).toEqual(rows.map(getVisibleText));
        expect(withinLimits(tree)).toBe(true);
      });
    }
  }
});

describe("toTree over rendered footers", () => {
  let root: string;
  let savedHome: string | undefined;
  beforeAll(() => {
    root = tmpEnv().root;
    savedHome = process.env.HOME;
    process.env.HOME = root;
  });
  afterAll(() => {
    if (savedHome === undefined) delete process.env.HOME;
    else process.env.HOME = savedHome;
    rmSync(root, { recursive: true, force: true });
  });

  // A small seeded generator, so a failing layout can be drawn again.
  let seed = 1;
  const random = (below: number) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % below;
  };
  const pick = <T>(list: readonly T[]): T => list[random(list.length)]!;
  const PIECES = ["a", " ", "  ", "|", "漢字", "e\u0301", "👨‍👩‍👧", "🇮🇳", "\u0001", "\u001b[31m", "\u001b", "\u0007", "\n", "\ud800", '"', "\\", "\u001b]8;;https://x\u0007"];
  const randomText = () => {
    if (random(10) === 0) return pick(PIECES).repeat(5_000);
    return Array.from({ length: random(12) }, () => pick(PIECES)).join("");
  };
  const TYPES: WidgetType[] = [...WIDGET_MANIFEST.map((entry) => entry.type), "separator", "flex-separator"];
  const COLORS = [undefined, ...COLOR_MAP.map((entry) => entry.name), "hex:5E81AC", "ansi256:200", "gradient:rainbow"];

  const randomItem = (id: number): WidgetItem => {
    const type = random(3) === 0 ? pick<WidgetType>(["custom-text", "custom-command", "flex-separator"]) : pick(TYPES);
    const color = pick(COLORS);
    return {
      id: String(id),
      type,
      customText: randomText(),
      commandPath: "never-run",
      preserveColors: random(2) === 0,
      bold: random(4) === 0,
      dim: pick([false, false, true, "parens" as const]),
      ...(color ? { color, backgroundColor: pick(COLORS) } : {}),
      ...(random(4) === 0 ? { merge: pick([true, "no-padding" as const]) } : {}),
    };
  };

  // Stands in for every program a widget would start.
  const background: BackgroundSource = {
    git: () => randomText(),
    changes: () => ({ additions: 1, deletions: 2 }),
    command: () => ({ status: 0, signal: null, stdout: randomText(), timedOut: false }),
  };

  const draw = (settings: Settings, isPreview: boolean) => {
    const context: RenderContext = {
      data: { payload_version: 1, session: { cwd: root, thread_title: randomText() } },
      now: new Date(0),
      terminalWidth: pick([null, 40, 120, 100_000]),
      isPreview,
      flexMarker: FLEX_MARKER,
      background,
    };
    return renderStatusLines(settings, context);
  };

  const settingsFor = (lines: WidgetItem[][], theme: string | undefined): Settings => ({
    ...DEFAULT_SETTINGS,
    lines,
    colorLevel: pick([0, 1, 2, 3] as const),
    defaultPadding: pick(["", " "]),
    ...(random(5) === 0 ? { overrideForegroundColor: "gradient:rainbow" } : {}),
    powerline: { ...DEFAULT_SETTINGS.powerline, enabled: theme !== undefined, theme },
  });

  const check = (rows: string[], label: string) => {
    const tree = toTree(rows);
    expect({ label, fits: withinLimits(tree), problems: problems(tree) }).toEqual({ label, fits: true, problems: [] });
  };

  // One property test serves the limits and the property list: both read the same trees.
  it("every widget, every Powerline theme and 200 random layouts stay within limits with no unknown property", () => {
    for (const { type } of WIDGET_MANIFEST) {
      for (const isPreview of [true, false]) {
        const item: WidgetItem = { id: "w", type, customText: randomText(), commandPath: "never-run" };
        check(draw(settingsFor([[item]], undefined), isPreview), type);
      }
    }
    const line = WIDGET_MANIFEST.slice(0, 12).map(({ type }, index) => ({ id: String(index), type, customText: "x" }));
    for (const theme of Object.keys(POWERLINE_THEMES)) {
      check(draw(settingsFor([line, line, line], theme), true), theme);
    }
    for (let layout = 0; layout < 200; layout++) {
      const lines = Array.from({ length: 1 + random(3) }, () => Array.from({ length: 1 + random(14) }, (_, id) => randomItem(id)));
      const theme = random(2) === 0 ? pick(Object.keys(POWERLINE_THEMES)) : undefined;
      check(draw(settingsFor(lines, theme), random(4) === 0), `layout ${layout}`);
    }
  });
});
