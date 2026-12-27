import { describe, expect, test } from "bun:test";
import { lstatSync, mkdirSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { runRefreshCommand } from "../../src/commands/refresh-command";
import { resolvePaths } from "../../src/paths";
import {
  CACHE_MAX_AGE_MS,
  CACHE_VERSION,
  cacheKey,
  readDocument,
  writeDocument,
  type CacheDocument,
} from "../../src/widgets/shared/cached-command";
import type { CommandResult, CommandRunner } from "../../src/widgets/shared/command-runner";
import { tmpEnv } from "../helpers";

describe("runRefreshCommand", () => {
  const fakeRunner = (result: Partial<CommandResult> = {}): { runner: CommandRunner; getCalls: () => any[] } => {
    const calls: any[] = [];
    const runner: CommandRunner = (opts) => {
      calls.push(opts);
      return {
        status: 0,
        signal: null,
        stdout: "result\n",
        errorCode: undefined,
        ...result,
      };
    };
    return { runner, getCalls: () => calls };
  };

  /** A home whose cache holds `doc` under the key of its command and folder. */
  const cached = (doc: Partial<CacheDocument> = {}) => {
    const { env } = tmpEnv();
    const dir = resolvePaths(env).commandCacheDir;
    const initial: CacheDocument = {
      version: CACHE_VERSION, command: "date", cwd: "/repo", input: '{"payload_version":1}',
      requestedAt: 100_000, result: null, producedAt: null, ...doc,
    };
    const key = cacheKey(initial.command, initial.cwd);
    writeDocument(join(dir, `${key}.json`), initial);
    return { env, dir, key, file: join(dir, `${key}.json`), initial };
  };

  test("key validation: hostile, too long, uppercase, or empty keys return 2 before building paths", () => {
    const { env } = tmpEnv();
    const { runner, getCalls } = fakeRunner();
    for (const key of ["../../evil", "0123456789abcdef0", "0123456789ABCDEF", ""]) {
      expect(runRefreshCommand(key, { env, runner })).toBe(2);
    }
    expect(getCalls()).toEqual([]);
    expect(lstatSync(resolvePaths(env).commandCacheDir, { throwIfNoEntry: false })).toBeUndefined();
  });

  test("absent, unparseable, or wrong-version document -> exit 0, nothing run", () => {
    const { env, key, file } = cached();
    const { runner, getCalls } = fakeRunner();
    rmSync(file);
    expect(runRefreshCommand(key, { env, runner })).toBe(0);
    for (const content of ["{ invalid json", JSON.stringify({ version: 99, command: "date", cwd: "/repo", input: "{}", requestedAt: 100 })]) {
      writeFileSync(file, content);
      expect(runRefreshCommand(key, { env, runner })).toBe(0);
    }
    expect(getCalls()).toEqual([]);
  });

  test("key mismatch: document whose (command, cwd) does not hash to argv key -> exit 2, nothing written", () => {
    const { env, key, file, initial } = cached();
    const other = { ...initial, cwd: "/different/repo" };
    writeDocument(file, other);
    const { runner, getCalls } = fakeRunner();
    expect(runRefreshCommand(key, { env, runner })).toBe(2);
    expect(getCalls()).toEqual([]);
    expect(readDocument(file)).toEqual(other);
  });

  test("happy path: executes command, records what came back, keeps request fields, written 0600", () => {
    const { env, key, file, initial } = cached();
    const { runner, getCalls } = fakeRunner({ stdout: "test output\n", status: 3 });
    expect(runRefreshCommand(key, { env, runner, now: () => 100_500 })).toBe(0);
    expect(getCalls()).toEqual([{ command: "date", input: initial.input, timeoutMs: 10_000, cwd: "/repo" }]);
    expect(readDocument(file)).toEqual({
      ...initial,
      producedAt: 100_500,
      failedAt: null,
      result: { stdout: "test output\n", status: 3, signal: null, errorCode: undefined, timedOut: false },
    });
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  test("document with cwd: '' -> runner receives cwd: undefined, key matches", () => {
    const { env, key } = cached({ cwd: "" });
    const { runner, getCalls } = fakeRunner();
    expect(runRefreshCommand(key, { env, runner })).toBe(0);
    expect(getCalls()[0]?.cwd).toBeUndefined();
  });

  test("exits non-zero when the result cannot be written", () => {
    const { env, key, file } = cached();
    const runner: CommandRunner = () => {
      // A folder with something in it, which a rename cannot replace
      rmSync(file);
      mkdirSync(join(file, "blocker"), { recursive: true });
      return { status: 0, signal: null, stdout: "hi" };
    };
    expect(runRefreshCommand(key, { env, runner })).toBe(1);
  });

  test("eviction removes *.json and .*tmp older than CACHE_MAX_AGE_MS", () => {
    const { env, dir, key, file } = cached();
    const now = 1_000_000_000_000;
    const ages = { old: (now - CACHE_MAX_AGE_MS - 10_000) / 1000, fresh: (now - 1000) / 1000 };
    const files = ["old-entry.json", ".9999.old.tmp", "old-not-cache.txt", "fresh-entry.json", ".1111.fresh.tmp"];
    for (const name of files) {
      const time = name.includes("old") ? ages.old : ages.fresh;
      writeFileSync(join(dir, name), "{}");
      utimesSync(join(dir, name), time, time);
    }
    expect(runRefreshCommand(key, { env, runner: fakeRunner().runner, now: () => now })).toBe(0);
    expect(readdirSync(dir).sort()).toEqual([basename(file), ...files.slice(2)].sort());
  });
});
