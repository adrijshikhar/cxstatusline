/**
 * Codex's background server runs from its own copy of the package it was first started from, in
 * `<CODEX_HOME>/packages/app-server-daemon`. A copy of the patched Codex stays there after the move
 * and knows nothing of the footer. Only a release that carries our record is ever deleted.
 */
import { lstatSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import type { Runner } from "../env";
import type { Paths } from "../paths";
import { word } from "../sh";
import { INSTALLATION_FILE, runningProcesses } from "./patched-setup";

export const STILL_RUNS = "Codex's background server still runs from the old patched Codex, and the footer would be mostly empty with it.";
export const STOP_IT = `${STILL_RUNS} Stop it now? This can interrupt running work.`;

/** A stop waits for running turns to end. */
const STOP_TIMEOUT_MS = 60_000;
const WAITS = 30;
const WAIT_MS = 100;

const rootOf = ({ codexHome }: Paths): string => join(codexHome, "packages", "app-server-daemon");

function realOr(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function isOurRelease(dir: string): boolean {
  try {
    if (!lstatSync(dir).isDirectory()) return false;
    const record = JSON.parse(readFileSync(join(dir, INSTALLATION_FILE), "utf8")) as { provenance?: { cxVersion?: unknown } };
    return typeof record?.provenance?.cxVersion === "string";
  } catch {
    return false;
  }
}

/**
 * Our releases there, when the server starts from one of them or when `current` is already gone (a
 * removal that was stopped midway). Nothing when it starts from a release that is not ours.
 */
export function daemonCopies(paths: Paths): readonly string[] {
  const releases = join(rootOf(paths), "releases");
  let names: string[];
  try {
    names = readdirSync(releases);
  } catch {
    return [];
  }
  const ours = names.map((name) => join(releases, name)).filter(isOurRelease);
  const current = join(rootOf(paths), "current");
  if (!lstatSync(current, { throwIfNoEntry: false })) return ours;
  return ours.some((dir) => realOr(dir) === realOr(current)) ? ours : [];
}

export interface CopyDeps {
  readonly paths: Paths;
  readonly run: Runner;
  readonly kill?: (pid: number, signal: NodeJS.Signals) => void;
}

/** Processes started from one of `dirs`, or null when the processes cannot be listed. */
function runningFrom(dirs: readonly string[], run: Runner): number[] | null {
  const roots = dirs.map((dir) => `${realOr(dir)}${sep}`);
  return runningProcesses(run)
    ?.filter(({ pid, program }) => pid !== process.pid && roots.some((root) => realOr(program).startsWith(root)))
    .map(({ pid }) => pid) ?? null;
}

/** `daemon stop` leaves the updater running, so what is left is ended here. True when all are gone. */
async function end(copies: readonly string[], { run, kill = process.kill.bind(process) }: CopyDeps): Promise<boolean> {
  for (const signal of ["SIGTERM", "SIGKILL"] as const) {
    for (const pid of runningFrom(copies, run) ?? []) {
      try {
        kill(pid, signal);
      } catch {
        // gone meanwhile, or not ours to signal: the next listing says which
      }
    }
    for (let i = 0; i < WAITS; i++) {
      if (runningFrom(copies, run)?.length === 0) return true;
      await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
    }
  }
  return false;
}

export interface Cleared {
  readonly lines: readonly string[];
  /** The copy is still there. */
  readonly left: boolean;
}

/** Removes the patched copy. A server that runs from it is stopped only when `agreed` says so. */
export async function clearDaemonCopy(deps: CopyDeps, bin: string, agreed: () => Promise<boolean>): Promise<Cleared> {
  const copies = daemonCopies(deps.paths);
  if (copies.length === 0) return { lines: [], left: false };
  const current = join(rootOf(deps.paths), "current");
  const leave = (why: string): Cleared => ({
    lines: [`${why} To remove it: \`${word(bin)} app-server daemon stop\`, then \`rm -rf ${[current, ...copies].map(word).join(" ")}\`.`],
    left: true,
  });
  const running = runningFrom(copies, deps.run);
  if (running === null) return leave("Codex's background server may still run from the old patched Codex: the running programs cannot be listed.");
  if (running.length > 0) {
    // After `daemon stop` only its updater is left, and ending that interrupts no one. Codex says so
    // with 1; anything else, such as no Codex to ask, is no answer.
    const serves = deps.run(bin, ["app-server", "daemon", "version"], { timeoutMs: STOP_TIMEOUT_MS }).status !== 1;
    if (serves && !(await agreed())) return leave(STILL_RUNS);
    // Its failure does not matter: whatever still runs is ended below.
    deps.run(bin, ["app-server", "daemon", "stop"], { timeoutMs: STOP_TIMEOUT_MS });
    if (!(await end(copies, deps))) return leave("Codex's background server from the old patched Codex could not be stopped.");
  }
  try {
    // The link first: without it Codex installs a server of its own.
    if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) rmSync(current);
    for (const dir of copies) rmSync(dir, { recursive: true, force: true });
  } catch (error) {
    return leave(`The old patched copy of Codex's background server could not be removed (${error instanceof Error ? error.message : String(error)}).`);
  }
  return { lines: [`removed the copy of the patched Codex that Codex's background server started from (${rootOf(deps.paths)}); Codex installs its own when it next needs one`], left: false };
}
