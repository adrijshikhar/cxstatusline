import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runProgram, type ProgramRunner } from "../../src/native/run-program";
import { execGitAsync } from "../../src/utils/git";
import { tmpEnv } from "../helpers";

const ISOLATED_KEYS = ["HOME", "XDG_CONFIG_HOME", "GIT_CONFIG_NOSYSTEM"] as const;
let saved: Record<string, string | undefined> = {};
let repo = "";

const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: "pipe" });
const signal = () => new AbortController().signal;
const result = (args: string[], runner: ProgramRunner = runProgram) =>
  execGitAsync(args, repo, "utf8", runner, signal());
/** The output alone, for the cases that expect an answer or a failure. */
const run = async (args: string[], runner: ProgramRunner = runProgram) => {
  const answer = await result(args, runner);
  return answer.status === "ok" ? answer.output : null;
};

function recording() {
  const calls: (readonly string[])[] = [];
  const runner: ProgramRunner = (request) => {
    calls.push(request.args);
    return runProgram(request);
  };
  return { calls, runner };
}

beforeEach(() => {
  const { env, root } = tmpEnv();
  saved = Object.fromEntries(ISOLATED_KEYS.map((key) => [key, process.env[key]]));
  Object.assign(process.env, { HOME: env.HOME, XDG_CONFIG_HOME: env.XDG_CONFIG_HOME, GIT_CONFIG_NOSYSTEM: "1" });
  repo = root;
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  writeFileSync(join(repo, "a.txt"), "one\n");
  git("add", "a.txt");
  git("commit", "-qm", "first");
});

afterEach(() => {
  for (const key of ISOLATED_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe("execGitAsync", () => {
  it("returns trimmed output", async () => {
    writeFileSync(join(repo, "a.txt"), "two\n");
    // The leading space of porcelain status is data; only the end is trimmed.
    expect(await run(["status", "--porcelain", "-uno"])).toBe(" M a.txt");
  });

  it("leaves latin1 output untrimmed", async () => {
    const output = await execGitAsync(["rev-parse", "--is-inside-work-tree"], repo, "latin1", runProgram, signal());
    expect(output).toEqual({ status: "ok", output: "true\n" });
  });

  it("tells an empty answer from a failure", async () => {
    expect(await result(["diff", "--shortstat"])).toEqual({ status: "ok", output: null });
    expect(await result(["rev-parse", "--verify", "--quiet", "no-such-ref"])).toEqual({ status: "failed", exitCode: 1 });
  });

  it("has no exit code for a run that was killed or could not start", async () => {
    for (const errorCode of [undefined, "ENOENT"]) {
      const failing: ProgramRunner = async () => ({ status: null, signal: null, stdout: "", errorCode });
      expect(await result(["rev-parse", "HEAD"], failing)).toEqual({ status: "failed", exitCode: null });
    }
  });

  it("hardens the command and takes no optional locks", async () => {
    const seen: Parameters<ProgramRunner>[0][] = [];
    await run(["rev-parse", "HEAD"], (request) => {
      seen.push(request);
      return runProgram(request);
    });
    expect(seen[0]!.args.slice(0, 4)).toEqual(["-c", "core.fsmonitor=", "-c", "safe.bareRepository=explicit"]);
    expect(seen[0]!.env!.GIT_OPTIONAL_LOCKS).toBe("0");
  });

  it("does not run a filter program added after the first call", async () => {
    const marker = join(repo, "ran");
    writeFileSync(join(repo, "a.txt"), "two\n");
    expect(await run(["diff", "--shortstat"])).toContain("1 insertion");
    git("config", "filter.x.clean", `touch "${marker}"; cat`);
    writeFileSync(join(repo, ".gitattributes"), "*.txt filter=x\n");
    writeFileSync(join(repo, "a.txt"), "three\n");

    expect(await run(["diff", "--shortstat"])).toContain("1 insertion");
    expect(existsSync(marker)).toBe(false);

    // Control: without the protection this repository does run the program.
    rmSync(marker, { force: true });
    git("diff", "--shortstat");
    expect(existsSync(marker)).toBe(true);
  });

  it("runs nothing but the config lookup when a filter cannot be turned off", async () => {
    git("config", "filter.a=b.clean", "cat");
    const { calls, runner } = recording();
    expect(await result(["status", "--porcelain"], runner)).toEqual({ status: "refused" });
    expect(calls.every((args) => args.includes("config"))).toBe(true);
    expect(calls.length).toBeGreaterThan(0);
  });

  it("runs nothing but the config lookup when the lookup fails", async () => {
    git("config", "filter.x.clean", "cat");
    const calls: (readonly string[])[] = [];
    const failing: ProgramRunner = async (request) => {
      calls.push(request.args);
      return { status: null, signal: "SIGKILL", stdout: "" };
    };
    expect(await result(["diff"], failing)).toEqual({ status: "failed", exitCode: null });
    expect(calls.every((args) => args.includes("config"))).toBe(true);
  });

  it("does not run the program a partial clone names to fetch with", async () => {
    const marker = join(repo, "ran");
    writeFileSync(join(repo, "a.txt"), "two\n");
    git("add", "a.txt");
    const blob = git("rev-parse", "HEAD:a.txt").trim();
    git("config", "core.repositoryformatversion", "1");
    git("config", "extensions.partialClone", "origin");
    git("config", "remote.origin.url", join(repo, "missing"));
    git("config", "remote.origin.promisor", "true");
    git("config", "remote.origin.uploadpack", `touch "${marker}"; false`);
    rmSync(join(repo, ".git", "objects", blob.slice(0, 2), blob.slice(2)));

    expect(await run(["diff", "--cached", "--shortstat"])).toBeNull();
    expect(existsSync(marker)).toBe(false);

    // Control: plain Git does run it.
    expect(() => git("diff", "--cached", "--shortstat")).toThrow();
    expect(existsSync(marker)).toBe(true);
  });

  it("does not run a hook when the diff would rewrite the index", async () => {
    const marker = join(repo, "ran");
    writeFileSync(join(repo, ".git", "hooks", "post-index-change"), `#!/bin/sh\ntouch "${marker}"\n`, { mode: 0o755 });
    utimesSync(join(repo, "a.txt"), 1_000_000, 1_000_000);

    expect(await run(["diff", "--shortstat"])).toBeNull();
    expect(existsSync(marker)).toBe(false);

    // Control: plain Git does run it.
    git("diff", "--shortstat");
    expect(existsSync(marker)).toBe(true);
  });
});
