/** Which processes a live run may stop. The developer's own Codex is on the same machine. */
import { describe, expect, test } from "bun:test";
import { listProcesses, parseProcesses, selectRun, stillRunning, type Running } from "./live/processes";

const ROOT = "/private/tmp/cxh-AbC123";
const SELF = 100;
const at = "Sun Dec 27 10:00:00 2026";
const proc = (pid: number, ppid: number, pgid: number, command: string): Running => ({ pid, ppid, pgid, started: at, command });

// The test runner's group, one run's processes, and a developer's Codex with its server.
const runner = [proc(90, 1, SELF, "bun run test:live:harness"), proc(SELF, 90, SELF, "bun test"), proc(101, SELF, SELF, "ps -A")];
const tui = proc(200, SELF, 200, "/cache/node_modules/.bin/codex --no-daemon");
const native = proc(201, 200, 200, "/cache/vendor/bin/codex --no-daemon");
const provider = proc(202, 201, 202, `bun provider.ts ${ROOT}`);
const server = proc(300, 1, 300, `${ROOT}/.codex/packages/bin/codex app-server --listen unix://`);
const updater = proc(301, 1, 301, `${ROOT}/.codex/packages/bin/codex app-server daemon pid-update-loop`);
const fetch = proc(302, 300, 300, "git-remote-https origin");
const orphan = proc(303, 1, 300, "git index-pack");
const developer = [
  proc(400, 1, 400, "/home/dev/.local/bin/codex --yolo"),
  proc(401, 400, 401, "uv run mcp"),
  proc(402, 1, 402, "/home/dev/.codex/packages/bin/codex app-server daemon pid-update-loop"),
];
const table = [...runner, tui, native, provider, server, updater, fetch, orphan, ...developer];
const pids = (found: readonly Running[]) => found.map((p) => p.pid).sort((a, b) => a - b);

describe("selectRun", () => {
  test("takes what names the home, the terminal's Codex, their descendants and the groups they lead", () => {
    expect(pids(selectRun(table, { root: ROOT, self: SELF, codex: 200 }))).toEqual([200, 201, 202, 300, 301, 302, 303]);
  });

  test("finds the server and its updater by the home path alone", () => {
    expect(pids(selectRun(table, { root: ROOT, self: SELF }))).toEqual([202, 300, 301, 302, 303]);
  });

  test("never takes the test runner's own group, even when it names the home", () => {
    const own = [...runner, proc(102, SELF, SELF, `grep ${ROOT}`), server];
    expect(pids(selectRun(own, { root: ROOT, self: SELF }))).toEqual([300]);
  });

  test("does not take a stranger that now has the pid of an ended Codex", () => {
    const reused = [...runner, proc(200, 1, 200, "/home/dev/.local/bin/codex"), proc(500, 200, 200, "uv run mcp")];
    expect(selectRun(reused, { root: ROOT, self: SELF })).toEqual([]);
    // Even if Codex is still thought to run: it was the runner's child, this one is not.
    expect(selectRun(reused, { root: ROOT, self: SELF, codex: 200 })).toEqual([]);
  });

  test("does not take the group of a process that only names the home", () => {
    const pipeline = [...runner, proc(600, 1, 600, "less notes"), proc(601, 1, 600, `tail -f ${ROOT}/log`)];
    expect(pids(selectRun(pipeline, { root: ROOT, self: SELF }))).toEqual([601]);
  });

  test("refuses a table that does not list the test runner", () => {
    expect(() => selectRun([server], { root: ROOT, self: SELF })).toThrow("own process");
  });
});

describe("stillRunning", () => {
  test("drops a pid that now belongs to another process", () => {
    const later = [proc(300, 1, 300, server.command), { ...updater, started: "Sun Dec 27 10:05:00 2026" }, proc(200, 1, 200, "vim")];
    expect(pids(stillRunning([server, updater, tui], later))).toEqual([300]);
  });
});

describe("the process listing", () => {
  test("reads pid, parent, group, start time and command line", () => {
    expect(parseProcesses(`  12     1    12 Sun Dec  7 09:08:07 2026     /bin/codex app-server --listen unix://\n`)).toEqual([
      { pid: 12, ppid: 1, pgid: 12, started: "Sun Dec  7 09:08:07 2026", command: "/bin/codex app-server --listen unix://" },
    ]);
  });

  test("includes the process asking", () => {
    expect(listProcesses().some((p) => p.pid === process.pid)).toBe(true);
  });

  test("throws when ps fails or says nothing usable, so that neither reads as nothing left", () => {
    expect(() => listProcesses(["false"])).toThrow("failed");
    expect(() => listProcesses(["true"])).toThrow("no processes");
  });
});
