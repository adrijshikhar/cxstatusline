/**
 * The two built programs these tests use, in a throwaway home: the editor, in a pseudo-terminal, and
 * the footer process Codex starts, asked over its pipes for the footer.
 */
import { Terminal } from "@xterm/headless";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { buildBundles } from "../../scripts/bundles";
import type { UiNode } from "../../src/native/tree";
import { createHome, type Home } from "../live/home";
import { ended } from "../live/processes";

export type { Home } from "../live/home";

/** How long an answer may take. CI can be ten times slower than a laptop. */
const SCREEN_MS = 30_000;
/** How long the footer may take to get right. */
const FOOTER_MS = 15_000;
const AT_ONCE = 4;
/** The palette's number for it. */
const GREY = 8;
const NODE = Bun.which("node")!;
const program = process.env.CXSTATUSLINE_TEST_NATIVE;
if (program !== undefined && !isAbsolute(program)) throw new Error("CXSTATUSLINE_TEST_NATIVE must name an absolute test executable.");
const SNAPSHOT = readFileSync(join(import.meta.dir, "..", "fixtures", "codex-snapshot-0.180.0.json"), "utf8");

let folder = "";
const running = new Set<Bun.Subprocess>();

export async function buildPrograms(): Promise<void> {
  folder = mkdtempSync(join(tmpdir(), "cxstatusline-editor-build-"));
  if (program) return;
  // Without a package.json beside them, Node would not read the bundles as modules.
  writeFileSync(join(folder, "package.json"), '{"type":"module"}');
  await buildBundles(folder, { CXSTATUSLINE_VERSION: '"9.9.9-test"' });
}

/** Ends whatever a test that ran out of time left behind, and removes the build. */
export function removePrograms(): void {
  for (const child of running) child.kill("SIGKILL");
  rmSync(folder, { recursive: true, force: true });
}

const start = (home: Home, args: readonly string[], options: object): Bun.Subprocess => {
  const command = program ? [program] : [NODE, join(folder, "cxstatusline.js")];
  const child = Bun.spawn([...command, ...args], { cwd: home.project, env: { ...home.env }, ...options });
  running.add(child);
  return child;
};

async function stop(child: Bun.Subprocess): Promise<void> {
  child.kill("SIGKILL");
  await child.exited;
  running.delete(child);
}

let free = AT_ONCE;
const waiting: (() => void)[] = [];

/** Runs `use` in a home of its own, at most four at once whatever `--max-concurrency` says. */
export async function withHome<T>(programs: Readonly<Record<string, string>>, use: (home: Home) => Promise<T>): Promise<T> {
  if (free > 0) free--;
  else await new Promise<void>((resolve) => waiting.push(resolve));
  try {
    const home = createHome();
    try {
      const bin = join(home.root, "bin");
      mkdirSync(bin);
      // First on the PATH, so that nothing asks GitHub or the user's own Codex.
      const stands = { gh: `echo '{"number":42,"state":"OPEN"}'`, codex: "exit 1", ...programs };
      for (const [name, body] of Object.entries(stands)) writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
      return await use({ ...home, env: { ...home.env, PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin` } });
    } finally {
      await home.remove();
    }
  } finally {
    const next = waiting.shift();
    if (next) next();
    else free++;
  }
}

export const settingsFile = (home: Home): string => join(home.env.XDG_CONFIG_HOME!, "cxstatusline", "settings.json");

/** Text on the screen, the character the editor's cursor is on, or how the first `of` is drawn, such as "160 on 26 bold". */
export type Shown = string | RegExp | { readonly cursor: string } | { readonly of: string; readonly look: string };

export interface Editor {
  screen(): string;
  /** Everything the editor wrote, with its escape sequences. */
  output(): string;
  shows(wanted: Shown): Promise<void>;
  /** Types `keys` and waits for `shows`, which must not be on the screen before. */
  press(keys: string, shows: Shown): Promise<void>;
  /** Types `keys` and waits for the editor to end. */
  exits(keys: string): Promise<number>;
  /** Changes the size of the terminal's window. */
  resize(columns: number, rows: number): void;
}

const named = (wanted: Shown): string => (typeof wanted === "string" || wanted instanceof RegExp ? String(wanted) : JSON.stringify(wanted));

/** Opens the editor, and ends it whatever `use` does. `opensWith` is its first screen. */
export async function withEditor<T>(
  home: Home,
  { columns = 200, rows = 60, opensWith = "Main Menu" },
  use: (editor: Editor) => Promise<T>,
): Promise<T> {
  const term = new Terminal({ cols: columns, rows, allowProposedApi: true, scrollback: 0 });
  const decoder = new TextDecoder();
  let output = "";
  const started = performance.now();
  const child = start(home, [], {
    terminal: {
      cols: columns,
      rows,
      data: (_: unknown, data: Uint8Array) => {
        output += decoder.decode(data, { stream: true });
        term.write(data);
      },
    },
  });
  // The editor asks the terminal what it can do.
  term.onData((reply) => child.terminal!.write(reply));

  const screen = (): string => {
    const buffer = term.buffer.active;
    return Array.from({ length: rows }, (_, row) => buffer.getLine(buffer.viewportY + row)?.translateToString(true) ?? "").join("\n").trimEnd();
  };
  /** The characters in inverse video or on grey, which is how the editor draws a cursor. */
  const cursor = (): string => {
    const buffer = term.buffer.active;
    const cells = Array.from({ length: rows * columns }, (_, i) => buffer.getLine(buffer.viewportY + Math.floor(i / columns))?.getCell(i % columns));
    return cells.map((cell) => (cell?.isInverse() || (cell?.isBgPalette() && cell.getBgColor() === GREY) ? cell.getChars() : "")).join("");
  };
  /** Colours are numbers of the palette or `#rrggbb`; text in the terminal's own is "plain". */
  const look = (of: string): string | undefined => {
    const lines = screen().split("\n");
    const row = lines.findIndex((line) => line.includes(of));
    const cell = term.buffer.active.getLine(term.buffer.active.viewportY + row)?.getCell(lines[row]?.indexOf(of) ?? 0);
    if (row < 0 || !cell) return undefined;
    const color = (rgb: boolean, value: number): string => (rgb ? `#${value.toString(16).padStart(6, "0")}` : String(value));
    const words = [
      cell.isFgDefault() ? "" : color(cell.isFgRGB(), cell.getFgColor()),
      cell.isBgDefault() ? "" : `on ${color(cell.isBgRGB(), cell.getBgColor())}`,
      cell.isBold() ? "bold" : "",
      cell.isDim() ? "dim" : "",
    ];
    return words.filter(Boolean).join(" ") || "plain";
  };
  const found = (wanted: Shown): boolean => {
    if (typeof wanted === "string") return screen().includes(wanted);
    if (wanted instanceof RegExp) return wanted.test(screen());
    return "cursor" in wanted ? cursor() === wanted.cursor : look(wanted.of) === wanted.look;
  };
  const fail = (why: string): never => {
    throw new Error(`${why}\n--- screen ---\n${screen()}\n--------------`);
  };
  let settleMs = 0;
  const shows = async (wanted: Shown, after: string): Promise<void> => {
    // Half a frame may still hold the text of the one before.
    const met = (): boolean => !term.modes.synchronizedOutputMode && found(wanted);
    for (const end = Date.now() + SCREEN_MS; !met(); await Bun.sleep(5)) {
      if (ended(child)) fail(`the editor ended with ${child.exitCode ?? child.signalCode} instead of showing ${named(wanted)} after ${after}`);
      if (Date.now() > end) fail(`the editor did not show ${named(wanted)} after ${after}`);
    }
    // React finishes a moment after it has drawn, and only then listens on a new screen.
    await Bun.sleep(settleMs);
  };

  try {
    await shows(opensWith, "starting");
    // As long as this machine needs: starting takes about 300 ms on a laptop.
    settleMs = Math.max(15, (performance.now() - started) / 20);
    await Bun.sleep(settleMs);
    return await use({
      screen,
      output: () => output,
      shows: (wanted) => shows(wanted, "a moment"),
      press: async (keys, wanted) => {
        const typed = JSON.stringify(keys);
        if (found(wanted)) fail(`${named(wanted)} is on the screen before ${typed}, so waiting for it proves nothing`);
        child.terminal!.write(keys);
        await shows(wanted, typed);
      },
      exits: async (keys) => {
        child.terminal!.write(keys);
        const code = await Promise.race([child.exited, Bun.sleep(SCREEN_MS)]);
        return typeof code === "number" ? code : fail(`the editor did not end after ${JSON.stringify(keys)}`);
      },
      resize: (to, tall) => {
        term.resize(to, tall);
        child.terminal!.resize(to, tall);
        columns = to;
        rows = tall;
      },
    });
  } finally {
    await stop(child);
    child.terminal!.close();
  }
}

/** Changes what Codex sends with a read. Reads are counted from 1. */
export type ChangeSnapshot = (snapshot: any, read: number) => void | Promise<void>;

/**
 * The footer, read as Codex reads it until it is `done`, or for fifteen seconds: Git, commands and
 * the terminal's width come a moment after the first read.
 */
export async function readFooter(home: Home, change: ChangeSnapshot, done: (tree: UiNode) => boolean): Promise<UiNode> {
  const child = start(home, ["provider"], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  try {
    const lines = readLines(child.stdout as ReadableStream<Uint8Array>);
    const end = Date.now() + FOOTER_MS;
    let tree: UiNode | undefined;
    for (let id = 1; ; id++) {
      const snapshot = JSON.parse(SNAPSHOT);
      snapshot.thread.workspace.cwd = home.project;
      await change(snapshot, id);
      const request = { jsonrpc: "2.0", id, method: "resources/read", params: { uri: "ui://cxstatusline/footer", _meta: { "com.openai/codex-statusline-state": snapshot } } };
      (child.stdin as Bun.FileSink).write(`${JSON.stringify(request)}\n`);
      const line = await Promise.race([lines.next(), Bun.sleep(Math.max(0, end - Date.now()))]);
      // Out of time: the last footer says more than that there is no further one.
      if (!line && tree) return tree;
      if (!line) throw new Error("the provider does not answer");
      if (line.done) throw new Error(`the provider ended: ${await new Response(child.stderr as ReadableStream).text()}`);
      tree = JSON.parse(JSON.parse(line.value).result.contents[0].text) as UiNode;
      if (done(tree) || Date.now() >= end) return tree;
      await Bun.sleep(50);
    }
  } finally {
    // It then ends the commands it runs, which a kill would leave behind.
    void (child.stdin as Bun.FileSink).end();
    await Promise.race([child.exited, Bun.sleep(3_000)]);
    await stop(child);
  }
}

async function* readLines(stream: ReadableStream<Uint8Array>): AsyncGenerator<string, undefined> {
  const decoder = new TextDecoder();
  let rest = "";
  for await (const chunk of stream) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
    rest = lines.pop()!;
    yield* lines;
  }
}
