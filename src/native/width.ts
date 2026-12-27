/**
 * How wide the footer may be. Codex runs the provider under a background server with no terminal
 * and does not send the width (openai/codex#69564), so we look for the user's own `codex` process
 * working in the same folder and ask for the size of its terminal. xstatusline
 * (https://github.com/wanghao9610/xstatusline, MIT) uses the same technique.
 */
import { realpathSync } from "node:fs";
import { readlink } from "node:fs/promises";
import { basename } from "node:path";
import type { BackgroundFacts } from "./background";
import type { ProgramRunner } from "./run-program";

const TERMINALS_TTL_MS = 10_000;
const COLUMNS_TTL_MS = 2_000;
// Every process of the user, those with a terminal last: macOS prints each program's whole path,
// so a busy machine goes well past the usual limit.
const PS_OUTPUT_BYTES = 4 * 1024 * 1024;
// Also keeps out `??` and `?`, which mean the process has no terminal.
const TERMINAL_NAME = /^[A-Za-z0-9/]+$/;
const PS_LINE = /^\s*(\d+)\s+(\S+)\s+(.+?)\s*$/;
const SIZE = /^\s*\d+\s+(\d+)\s*$/;
// Where Codex might one day put the width, under `app`.

export interface WidthDeps {
  readonly background: BackgroundFacts;
  readonly run: ProgramRunner;
  readonly platform: NodeJS.Platform;
}

interface CodexProcess {
  readonly pid: string;
  readonly terminal: string;
}

type ReadLink = (path: string) => Promise<string>;

/** A folder that has gone keeps its name, and so matches only itself. */
function resolved(folder: string): string {
  try {
    return realpathSync(folder);
  } catch {
    return folder;
  }
}

/** The user's `codex` processes that have a terminal. */
async function codexProcesses(run: ProgramRunner, signal: AbortSignal): Promise<readonly CodexProcess[]> {
  const uid = process.getuid?.();
  if (uid === undefined) return [];
  const args = ["-u", String(uid), "-o", "pid=,tty=,comm="];
  const result = await run({ file: "ps", args, signal, maxOutputBytes: PS_OUTPUT_BYTES });
  // A list cut off at the limit can still exit 0, and would read as "no terminals".
  if (result.status !== 0 || result.errorCode) throw new Error("ps gave no answer");
  return result.stdout.split("\n").flatMap((line) => {
    const [, pid, tty, name] = PS_LINE.exec(line) ?? [];
    // macOS gives the program's path, Linux only its name.
    if (!pid || !tty || !name || basename(name) !== "codex" || !TERMINAL_NAME.test(tty)) return [];
    return [{ pid, terminal: `/dev/${tty}` }];
  });
}

/** Each process's folder by pid, from one call for all of them. */
async function foldersFromLsof(
  pids: readonly string[],
  run: ProgramRunner,
  signal: AbortSignal
): Promise<ReadonlyMap<string, string>> {
  const result = await run({
    file: "lsof",
    args: ["-a", "-d", "cwd", "-Fpn", "-p", pids.join(",")],
    // Without a UTF-8 locale lsof writes other letters as \xNN.
    env: { ...process.env, LC_ALL: "en_US.UTF-8" },
    signal,
  });
  // It exits with 1 when some processes have gone, and still prints the others. Printing nothing
  // is a failure: taken as "no terminals" it would replace the last good list.
  const answered = result.status === 0 || (result.status === 1 && result.stdout !== "");
  if (!answered) throw new Error("lsof gave no answer");
  const folders = new Map<string, string>();
  let pid = "";
  for (const line of result.stdout.split("\n")) {
    if (line.startsWith("p")) pid = line.slice(1);
    else if (line.startsWith("n")) folders.set(pid, line.slice(1));
  }
  return folders;
}

async function foldersFromProc(
  pids: readonly string[],
  readLink: ReadLink
): Promise<ReadonlyMap<string, string>> {
  const links = await Promise.all(
    pids.map(async (pid) => {
      // A process that has gone has no folder to compare.
      const folder = await readLink(`/proc/${pid}/cwd`).catch(() => undefined);
      return folder === undefined ? [] : [[pid, folder] as const];
    })
  );
  return new Map(links.flat());
}

/** The terminals of the `codex` processes working in `cwd`. Rejects when they cannot be listed. */
export async function findTerminals(
  cwd: string,
  run: ProgramRunner,
  platform: NodeJS.Platform,
  signal: AbortSignal,
  readLink: ReadLink = readlink
): Promise<readonly string[]> {
  const processes = await codexProcesses(run, signal);
  if (processes.length === 0) return [];
  const pids = processes.map((found) => found.pid);
  const folders = platform === "linux"
    ? await foldersFromProc(pids, readLink)
    : await foldersFromLsof(pids, run, signal);
  const wanted = resolved(cwd);
  const terminals = processes.flatMap(({ pid, terminal }) => {
    const folder = folders.get(pid);
    return folder !== undefined && resolved(folder) === wanted ? [terminal] : [];
  });
  return [...new Set(terminals)];
}

export async function readColumns(
  terminal: string,
  run: ProgramRunner,
  platform: NodeJS.Platform,
  signal: AbortSignal
): Promise<number | null> {
  const flag = platform === "linux" ? "-F" : "-f";
  const result = await run({ file: "stty", args: [flag, terminal, "size"], signal });
  const columns = result.status === 0 ? Number(SIZE.exec(result.stdout)?.[1] ?? 0) : 0;
  return columns > 0 ? columns : null;
}

/** What is known now: the narrowest of the terminals, or null. */
export function knownWidth(
  cwd: string | undefined,
  { background, run, platform }: WidthDeps
): number | null {
  if (!cwd) return null;
  const terminals = background.get(JSON.stringify(["terminals", cwd]), {
    ttlMs: TERMINALS_TTL_MS,
    run: (signal) => findTerminals(cwd, run, platform, signal),
  });
  // Only the terminals listed now are asked, so one that has gone takes its old width with it.
  const widths = (terminals ?? []).flatMap((terminal) => {
    const columns = background.get(JSON.stringify(["columns", terminal]), {
      ttlMs: COLUMNS_TTL_MS,
      run: (signal) => readColumns(terminal, run, platform, signal),
    });
    return typeof columns === "number" ? [columns] : [];
  });
  return widths.length > 0 ? Math.min(...widths) : null;
}
