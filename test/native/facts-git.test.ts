import { describe, expect, it, jest } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runProgram } from "../../src/native/run-program";
import type { CommandResult } from "../../src/widgets/shared/command-runner";
import {
  exit, gitArgs, hang, JSON_NEEDS, KILLED, ok, reader, sandbox, settle, SYMBOLIC_REF,
  useSandbox,
} from "./facts-helpers";

useSandbox();

describe("Git facts", () => {
  it("refreshes after 5 s, or 1 s after the snapshot changes", async () => {
    const { calls, read } = reader();
    const ask = async (revision: string) => {
      read(undefined, { revision }).source.git(SYMBOLIC_REF, sandbox.repo, "utf8");
      await settle();
      return calls.length;
    };
    expect(await ask("a")).toBe(1);
    sandbox.time += 5_000;
    expect(await ask("a")).toBe(1);
    sandbox.time += 1;
    expect(await ask("a")).toBe(2);
    sandbox.time += 999;
    expect(await ask("b")).toBe(2);
    sandbox.time += 1;
    expect(await ask("b")).toBe(3);
  });

  it("answers the same question the same way within one render", async () => {
    const { read } = reader();
    const { source } = read();
    expect(source.git(SYMBOLIC_REF, sandbox.repo, "utf8")).toBeUndefined();
    await settle();
    expect(source.git(SYMBOLIC_REF, sandbox.repo, "utf8")).toBeUndefined();
    expect(read().source.git(SYMBOLIC_REF, sandbox.repo, "utf8")).toBe("refs/heads/main");
  });

  /** What git() and changes() say once `script` has had time to answer. */
  function watch(script: () => CommandResult | Promise<CommandResult>) {
    const { read } = reader(() => script());
    return async () => {
      const ask = () => {
        const { source } = read();
        return {
          head: source.git(SYMBOLIC_REF, sandbox.repo, "utf8"),
          changes: source.changes(sandbox.repo),
        };
      };
      ask();
      await settle();
      return ask();
    };
  }

  const ONE_EACH = { head: "1 insertion(+)", changes: { additions: 2, deletions: 0 } };

  it("gives zero for an empty diff", async () => {
    const look = watch(() => ok());
    expect(await look()).toEqual({ head: null, changes: { additions: 0, deletions: 0 } });
  });

  it("has no value, rather than none, when the first run fails or is killed", async () => {
    for (const result of [KILLED, { ...KILLED, signal: null, errorCode: "ENOENT" }]) {
      expect(await watch(() => result)()).toEqual({ head: undefined, changes: undefined });
    }
    expect((await watch(() => exit(128))()).changes).toBeUndefined();
  });

  it("keeps a good value when Git is killed", async () => {
    let result = ok("1 insertion(+)");
    const look = watch(() => result);
    expect(await look()).toEqual(ONE_EACH);
    result = KILLED;
    sandbox.time += 5_001;
    expect(await look()).toEqual(ONE_EACH);
  });

  it("keeps good counts when a diff fails, and takes Git's no for the branch", async () => {
    let result = ok("1 insertion(+)");
    const look = watch(() => result);
    await look();
    // As on a HEAD that has just been detached.
    result = exit(128);
    sandbox.time += 5_001;
    await look();
    expect(await look()).toEqual({ head: null, changes: ONE_EACH.changes });
  });

  it("keeps a good value while Git hangs", async () => {
    jest.useFakeTimers();
    let hangs = false;
    const { calls, read } = reader((request) => (hangs ? hang(request) : ok("1 insertion(+)")));
    const ask = async () => {
      const { source } = read();
      const value = [source.git(SYMBOLIC_REF, sandbox.repo, "utf8"), source.changes(sandbox.repo)];
      await settle();
      return value;
    };
    await ask();
    hangs = true;
    sandbox.time += 5_001;
    await ask();
    jest.advanceTimersByTime(10_000);
    await settle();
    expect(calls.at(-1)!.signal.aborted).toBe(true);
    expect(await ask()).toEqual(["1 insertion(+)", { additions: 2, deletions: 0 }]);
  });

  it("has no changes when a filter program cannot be turned off", async () => {
    writeFileSync(join(sandbox.repo, ".git", "config"), "[filter \"a=b\"]\n\tclean = cat\n");
    const { calls, read } = reader((request) =>
      gitArgs(request)[0] === "config" ? ok("local\0filter.a=b.clean\ncat\0") : ok()
    );
    read().source.changes(sandbox.repo);
    await settle();
    expect(read().source.changes(sandbox.repo)).toBeUndefined();
    expect(calls.every((call) => call.args.includes("config"))).toBe(true);
  });
});

/** Asks until the first run is done. */
async function until<T>(ask: () => T | undefined): Promise<T> {
  for (let i = 0; i < 1_000; i += 1) {
    const value = ask();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("never answered");
}

describe("changes in a real repository", () => {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: sandbox.repo, encoding: "utf8", stdio: "pipe" });
  const commit = (file: string, body: string) => {
    writeFileSync(join(sandbox.repo, file), body);
    git("add", file);
    git("commit", "-qm", file);
  };

  /** main and feature share one commit; each then adds its own. */
  function makeRepo(defaultBranch = "main"): void {
    rmSync(sandbox.repo, { recursive: true, force: true });
    mkdirSync(sandbox.repo);
    git("init", "-q");
    git("symbolic-ref", "HEAD", `refs/heads/${defaultBranch}`);
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "Test");
    commit("a.txt", "one\n");
    git("checkout", "-qb", "feature");
    commit("b.txt", "1\n2\n");
    git("checkout", "-q", defaultBranch);
    commit("c.txt", "x\ny\nz\n");
    git("checkout", "-q", "feature");
  }

  async function committed() {
    let active = 0;
    const { read } = reader((request) => {
      active += 1;
      return runProgram(request).finally(() => (active -= 1));
    });
    read(JSON_NEEDS);
    // One run starts its programs one after another, so none left means it is done.
    do await new Promise((resolve) => setTimeout(resolve, 50));
    while (active > 0);
    return read(JSON_NEEDS).local.changes;
  }

  it("counts the committed changes against origin/HEAD for custom commands", async () => {
    makeRepo("trunk");
    git("update-ref", "refs/remotes/origin/dev", "trunk");
    git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/dev");
    // Would give a different count if it were taken for the default branch.
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    writeFileSync(join(sandbox.repo, "a.txt"), "one\nuncommitted\n");
    expect(await committed()).toEqual({ additions: 2, deletions: 0 });
  });

  it("falls back to a usual default branch without origin/HEAD", async () => {
    makeRepo("master");
    expect(await committed()).toEqual({ additions: 2, deletions: 0 });
  });

  it("has no changes without a base", async () => {
    makeRepo("trunk");
    expect(await committed()).toBeUndefined();
  });

  it("has no changes for a branch that shares no history, or has no commit", async () => {
    makeRepo();
    git("checkout", "-q", "--orphan", "alone");
    expect(await committed()).toBeUndefined();
    commit("d.txt", "d\n");
    expect(await committed()).toBeUndefined();
  });

  it("keeps the committed counts when Git fails on the way to them", async () => {
    makeRepo();
    let broken = false;
    const { read } = reader((request) =>
      broken && gitArgs(request)[0] === "merge-base" ? Promise.resolve(KILLED) : runProgram(request)
    );
    const ask = () => read(JSON_NEEDS).local.changes;
    expect(await until(ask)).toEqual({ additions: 2, deletions: 0 });
    broken = true;
    sandbox.time += 5_001;
    ask();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(ask()).toEqual({ additions: 2, deletions: 0 });
  });

  it("counts staged plus unstaged edits for the widget", async () => {
    makeRepo();
    writeFileSync(join(sandbox.repo, "a.txt"), "one\nstaged\n");
    git("add", "a.txt");
    writeFileSync(join(sandbox.repo, "b.txt"), "1\n");
    const { read } = reader(runProgram);
    expect(await until(() => read().source.changes(sandbox.repo))).toEqual({ additions: 1, deletions: 1 });
  });
});
