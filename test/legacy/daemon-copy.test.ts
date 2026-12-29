import { afterEach, describe, expect, jest, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clearDaemonCopy, daemonCopies, STILL_RUNS } from "../../src/legacy/daemon-copy";
import { resolvePaths } from "../../src/paths";
import { tmpEnv } from "../helpers";
import { daemonCopy } from "./daemon-copy-fixture";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function setup() {
  const { env, root } = tmpEnv();
  roots.push(root);
  return resolvePaths(env);
}

// The process list is faked through `ps`, which Linux does not use.
const faked = test.skipIf(process.platform === "linux");

/** `ps` shows `running`; `killed` is what was signalled, and a signal ends a process unless `deaf`. */
function world(running: { pid: number; program: string }[], deaf = false, serves: boolean | null = true) {
  const ran: string[] = [];
  const killed: string[] = [];
  let alive = [...running];
  return {
    ran,
    killed,
    run: (cmd: string, args: readonly string[]) => {
      if (args.at(-1) === "version") return { status: serves === null ? null : serves ? 0 : 1, stdout: "", stderr: "" };
      if (cmd !== "ps") ran.push([cmd, ...args].join(" "));
      return { status: 0, stdout: alive.map((p) => `${String(p.pid).padStart(5)} ${p.program}`).join("\n"), stderr: "" };
    },
    kill: (pid: number, signal: string) => {
      killed.push(`${pid} ${signal}`);
      if (!deaf) alive = alive.filter((p) => p.pid !== pid);
    },
  };
}

const never = async (): Promise<boolean> => { throw new Error("asked"); };
const yes = async (): Promise<boolean> => true;
const no = async (): Promise<boolean> => false;

describe("daemonCopies", () => {
  test("is our release when the server starts from it, or when only it is left", () => {
    const paths = setup();
    expect(daemonCopies(paths)).toEqual([]);
    const copy = daemonCopy(paths);
    expect(daemonCopies(paths)).toEqual([copy.release]);
    rmSync(copy.current);
    expect(daemonCopies(paths)).toEqual([copy.release]);
  });

  test("is nothing when the server starts from a release that is not ours", () => {
    const paths = setup();
    const copy = daemonCopy(paths);
    const official = join(copy.root, "releases", "0.180.0-aarch64-apple-darwin");
    mkdirSync(official, { recursive: true });
    rmSync(copy.current);
    symlinkSync(official, copy.current);
    expect(daemonCopies(paths)).toEqual([]);
  });
});

describe("clearDaemonCopy", () => {
  test("removes a copy nothing runs from, and only that", async () => {
    const paths = setup();
    const copy = daemonCopy(paths);
    writeFileSync(join(copy.root, "install.lock"), "");
    const result = await clearDaemonCopy({ paths, ...world([]) }, "/stock/codex", never);
    expect(result).toEqual({ lines: [expect.stringContaining(copy.root)], left: false });
    expect(existsSync(copy.release)).toBe(false);
    expect(lstatSync(copy.current, { throwIfNoEntry: false })).toBeUndefined();
    expect(existsSync(join(copy.root, "install.lock"))).toBe(true);
  });

  const updater = (release: string, current: string) => [{ pid: 71, program: join(current, "bin", "codex") }, { pid: 72, program: join(release, "bin", "codex") }];

  faked("leaves a running copy and names both commands when the answer is no", async () => {
    const paths = setup();
    const copy = daemonCopy(paths);
    const w = world(updater(copy.release, copy.current));
    const result = await clearDaemonCopy({ paths, ...w }, "/stock/codex", no);
    expect(result).toEqual({
      lines: [`${STILL_RUNS} To remove it: \`/stock/codex app-server daemon stop\`, then \`rm -rf ${copy.current} ${copy.release}\`.`],
      left: true,
    });
    expect(existsSync(copy.release)).toBe(true);
    expect([w.ran, w.killed]).toEqual([[], []]);
  });

  faked("stops the server, ends what still runs from the copy, and removes it", async () => {
    const paths = setup();
    const copy = daemonCopy(paths);
    const w = world([...updater(copy.release, copy.current), { pid: 9, program: "/sbin/launchd" }]);
    const result = await clearDaemonCopy({ paths, ...w }, "/stock/codex", yes);
    expect(result.left).toBe(false);
    expect(w.ran).toEqual(["/stock/codex app-server daemon stop"]);
    expect(w.killed).toEqual(["71 SIGTERM", "72 SIGTERM"]);
    expect(existsSync(copy.release)).toBe(false);
  });

  faked("asks when no Codex can say whether the server runs", async () => {
    const paths = setup();
    const copy = daemonCopy(paths);
    const w = world(updater(copy.release, copy.current), false, null);
    expect((await clearDaemonCopy({ paths, ...w }, "codex", no)).left).toBe(true);
    expect(w.killed).toEqual([]);
    expect(existsSync(copy.release)).toBe(true);
  });

  faked("ends an updater that outlived its server without asking", async () => {
    const paths = setup();
    const copy = daemonCopy(paths);
    const w = world(updater(copy.release, copy.current).slice(1), false, false);
    expect((await clearDaemonCopy({ paths, ...w }, "/stock/codex", never)).left).toBe(false);
    expect(w.killed).toEqual(["72 SIGTERM"]);
    expect(existsSync(copy.release)).toBe(false);
  });

  faked("keeps the copy when a process will not end", async () => {
    const paths = setup();
    const copy = daemonCopy(paths);
    const w = world(updater(copy.release, copy.current), true);
    jest.useFakeTimers();
    try {
      const clearing = clearDaemonCopy({ paths, ...w }, "/stock/codex", yes);
      await Promise.resolve(); // Let the answer reach the stop loop.
      for (const signal of ["SIGTERM", "SIGKILL"]) {
        // Each poll schedules its next timer after the previous wait resolves.
        for (let i = 0; i < 30; i++) {
          expect(w.killed.at(-1)).toBe(`72 ${signal}`);
          jest.advanceTimersByTime(100);
          await Promise.resolve();
        }
      }
      expect((await clearing).left).toBe(true);
      expect(existsSync(copy.release)).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  }, 20_000);

  faked("keeps the copy when the running programs cannot be listed", async () => {
    const paths = setup();
    const copy = daemonCopy(paths);
    const run = () => ({ status: 1, stdout: "", stderr: "" });
    const result = await clearDaemonCopy({ paths, run }, "/stock/codex", never);
    expect(result.left).toBe(true);
    expect(existsSync(copy.release)).toBe(true);
  });
});
