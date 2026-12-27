/**
 * The patched-Codex build of 0.26 and earlier: how to tell it is still there, and its own release
 * taking it out. Also the process list, for the background server's copy.
 */
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync, readdirSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import type { Env, Runner } from "../env";
import type { Paths } from "../paths";

/** The launcher markers of the flat layout and of the generation layout. */
export const WRAPPER_MARKER = "# cxstatusline-wrapper v1";
export const WRAPPER_MARKER_V2 = "# cxstatusline-wrapper v2";
const WRAPPER_MARKERS = [WRAPPER_MARKER, WRAPPER_MARKER_V2];
export const HOOK_STATUS_MESSAGE = "cxstatusline: checking Codex version";
/** The metadata file it put in each build. */
export const INSTALLATION_FILE = "installation.json";

export const OLD_REVERT = "npx --yes cxstatusline@0.26.0 revert";
export const MOVING = `cxstatusline no longer needs a patched Codex. Putting your own Codex back with \`${OLD_REVERT}\`; this can take a minute.`;
export const REVIEW_HOOKS = "Codex may ask once to review your other hooks; this is expected.";
const OLD_REVERT_TIMEOUT_MS = 120_000;

export function isOurWrapper(path: string): boolean {
  try {
    const fd = openSync(path, "r");
    try {
      // The managed marker is in the short header. Discovery also probes large native binaries.
      const header = Buffer.alloc(256);
      const size = readSync(fd, header, 0, header.length, 0);
      const head = header.toString("utf8", 0, size).split("\n").slice(0, 3);
      return WRAPPER_MARKERS.some((marker) => head.includes(marker));
    } finally {
      closeSync(fd);
    }
  } catch {
    return false;
  }
}

/** The launcher file we wrote. A symlink is never it, whatever it points at. */
export function isOurLauncher(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isFile() === true && isOurWrapper(path);
}

function read(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

export function hasPatchedSetup(paths: Paths): boolean {
  return isOurLauncher(paths.wrapperPath)
    || lstatSync(paths.currentGeneration, { throwIfNoEntry: false }) !== undefined
    || (existsSync(paths.generationsDir) && readdirSync(paths.generationsDir).length > 0)
    || existsSync(paths.patchedBin)
    || read(paths.hooksFile).includes(HOOK_STATUS_MESSAGE);
}

/** The stock Codex that `codex` will start again after 0.26.0's revert, as 0.26.0 recorded it. */
export function codexToRestore({ stateDir }: Paths): string | null {
  try {
    const target: unknown = JSON.parse(read(join(stateDir, "state.json"))).launcher_restore?.target;
    return typeof target === "string" && existsSync(target) ? target : null;
  } catch {
    return null; // no record, or one that cannot be read: PATH may still know
  }
}

/**
 * Null once our launcher is gone, otherwise what to tell the user. 0.26.0 knows its own layout;
 * from the home folder, so that npx does not take a checkout of ours for the package. It asks for a
 * newer Node than it needs, which only `engine-strict` turns into a refusal.
 */
export function undoPatched({ env, paths, run }: { env: Env; paths: Paths; run: Runner }, again: string): string | null {
  const [command, ...args] = OLD_REVERT.split(" ");
  const result = run(command!, args, { cwd: paths.home, env: { ...env, npm_config_engine_strict: "false" } as NodeJS.ProcessEnv, timeoutMs: OLD_REVERT_TIMEOUT_MS });
  if (result.status === 0 && !isOurLauncher(paths.wrapperPath)) return null;
  const silent = result.status === null ? "`npx` could not be started or took longer than two minutes." : "";
  const said = `${result.stdout}${result.stderr}`.trim() || silent;
  return `${said}${said ? "\n" : ""}That did not finish. Run \`cd ~ && ${OLD_REVERT}\` yourself, then \`cxstatusline ${again}\` again.`;
}

function programOf(dir: string): string | null {
  try {
    return readlinkSync(join(dir, "exe"));
  } catch {
    try {
      // `exe` can be refused where `cmdline` is not; the wrapper starts Codex by its full path.
      return readFileSync(join(dir, "cmdline"), "utf8").split("\0")[0] || null;
    } catch {
      return null; // gone meanwhile
    }
  }
}

export interface Running {
  readonly pid: number;
  readonly program: string;
}

/**
 * Every running process with its program path, or null when they cannot be listed.
 * Linux `ps` gives only a name, so there the paths come from `/proc/<pid>/exe`.
 */
export function runningProcesses(run: Runner, platform: NodeJS.Platform = process.platform, procDir = "/proc"): Running[] | null {
  if (platform !== "linux") {
    const ps = run("ps", ["-axo", "pid=,comm="]);
    if (ps.status !== 0) return null;
    return ps.stdout.split("\n").flatMap((line) => {
      const [, pid, program] = /^\s*(\d+)\s+(.+)$/.exec(line) ?? [];
      return program ? [{ pid: Number(pid), program }] : [];
    });
  }
  let pids: string[];
  try {
    pids = readdirSync(procDir).filter((name) => /^\d+$/.test(name));
  } catch {
    return null;
  }
  return pids.flatMap((pid) => {
    const program = programOf(join(procDir, pid));
    return program ? [{ pid: Number(pid), program }] : [];
  });
}

