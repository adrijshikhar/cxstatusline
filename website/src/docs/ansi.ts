/** Turns the renderer's terminal output into pieces a web page can draw. */
export interface Run {
  text: string;
  color?: string;
  background?: string;
  bold?: true;
  dim?: true;
}

const BASIC = [
  "#1b2430", "#e06c75", "#98c379", "#e5c07b", "#61afef", "#c678dd", "#56b6c2", "#cdd9e5",
  "#5c6370", "#ff7b86", "#b5e890", "#ffd68a", "#82c4ff", "#de9bf0", "#7fd8e2", "#ffffff",
];
const CUBE = [0, 95, 135, 175, 215, 255];

function indexed(n: number): string {
  if (n < 16) return BASIC[n]!;
  if (n > 231) return `rgb(${Array(3).fill(8 + 10 * (n - 232)).join(" ")})`;
  return `rgb(${[36, 6, 1].map((step) => CUBE[Math.floor((n - 16) / step) % 6]).join(" ")})`;
}

type Style = Omit<Run, "text">;

function apply(style: Style, codes: readonly number[]): Style {
  let next: Style = { ...style };
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i]!;
    const drop = (...keys: (keyof Style)[]) => { next = Object.fromEntries(Object.entries(next).filter(([key]) => !keys.includes(key as keyof Style))); };
    if (code === 0) next = {};
    else if (code === 1) next = { ...next, bold: true };
    else if (code === 2) next = { ...next, dim: true };
    else if (code === 22) drop("bold", "dim");
    else if (code === 39) drop("color");
    else if (code === 49) drop("background");
    else if (code === 38 || code === 48) {
      const rgb = codes[i + 1] === 2;
      const value = rgb ? `rgb(${codes.slice(i + 2, i + 5).join(" ")})` : indexed(codes[i + 2]!);
      next = { ...next, [code === 38 ? "color" : "background"]: value };
      i += rgb ? 4 : 2;
    } else if (code >= 30 && code < 38) next = { ...next, color: BASIC[code - 30]! };
    else if (code >= 40 && code < 48) next = { ...next, background: BASIC[code - 40]! };
    else if (code >= 90 && code < 98) next = { ...next, color: BASIC[code - 82]! };
    else if (code >= 100 && code < 108) next = { ...next, background: BASIC[code - 92]! };
  }
  return next;
}

export function runsOf(row: string): Run[] {
  const runs: Run[] = [];
  let style: Style = {};
  for (const part of row.replace(/\x1b\]8;.*?(?:\x1b\\|\x07)/g, "").split(/(\x1b\[[0-9;]*m)/)) {
    const codes = /^\x1b\[([0-9;]*)m$/.exec(part);
    if (codes) style = apply(style, (codes[1] || "0").split(";").map(Number));
    else if (part) runs.push({ text: part, ...style });
  }
  return runs;
}
