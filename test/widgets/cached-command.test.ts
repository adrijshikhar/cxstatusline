import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { chmodSync, mkdirSync, readdirSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import {
  CACHE_VERSION,
  cacheKey,
  productionCacheDeps,
  readDocument,
  resolveCommandText,
  scheduleRefresh,
  writeDocument,
  type CacheDeps,
  type CacheDocument,
} from "../../src/widgets/shared/cached-command";
import { tmpEnv } from "../helpers";
import { writeFileAtomic } from "../../src/atomic";
import type { RenderContext } from "../../src/types/RenderContext";
import type { WidgetItem } from "../../src/types/Widget";
import { renderStatusLines } from "../../src/utils/renderer";
import { DEFAULT_SETTINGS, type Settings } from "../../src/types/Settings";
import { getWidget } from "../../src/utils/widgets";
import { RENDER_BUDGET_MS, takeBudget } from "../../src/widgets/shared/command-runner";

const CWD = "/my/repo";

const document = (overrides: Partial<CacheDocument> = {}): CacheDocument => ({
  version: CACHE_VERSION,
  command: "date",
  cwd: CWD,
  input: "{}",
  requestedAt: 100_000,
  result: null,
  producedAt: null,
  failedAt: null,
  ...overrides,
});
const output = (stdout: string) => ({ stdout, status: 0, signal: null, errorCode: undefined, timedOut: false });

test("cacheKey is 16 lowercase hex characters that change with the command and the folder", () => {
  const key = cacheKey("date", "/repo");
  expect(key).toMatch(/^[0-9a-f]{16}$/);
  expect(cacheKey("date", "/repo")).toBe(key);
  expect(cacheKey("date -u", "/repo")).not.toBe(key);
  expect(cacheKey("date", "/other")).not.toBe(key);
  expect(cacheKey("date", undefined)).toBe(cacheKey("date", ""));
});

describe("readDocument", () => {
  const now = 1_000_000;
  const good = document({ requestedAt: now, producedAt: now, result: output("hello\n") });

  test("gives back what was written, and allows a clock up to a minute behind", () => {
    const file = join(tmpEnv().root, "doc.json");
    for (const doc of [document(), good, { ...good, requestedAt: now + 50_000, producedAt: now + 50_000 }]) {
      writeDocument(file, doc);
      expect(readDocument(file, now)).toEqual(doc);
      expect(readDocument(file, () => now)).toEqual(doc);
    }
  });

  test.each([
    ["no file", null],
    ["text that is not JSON", "{ invalid json"],
    ["another version", { ...good, version: 99 }],
    ["no command", { ...good, command: undefined }],
    ["a production time that is no number", { ...good, producedAt: "x" }],
    ["a failure time that is no number", { ...good, failedAt: "x" }],
    ["output that is no text", { ...good, result: { ...good.result, stdout: 12345 } }],
    ["a request from the future", { ...good, requestedAt: now + 61_000 }],
    ["output from the future", { ...good, producedAt: now + 61_000 }],
  ])("is a miss for %s", (_, content) => {
    const file = join(tmpEnv().root, "doc.json");
    if (content !== null) writeFileAtomic(file, typeof content === "string" ? content : JSON.stringify(content));
    expect(readDocument(file, now)).toBe("miss");
  });
});

describe("permissions", () => {
  test("file written by writeDocument is 0600 and created directory is 0700", () => {
    const dir = join(tmpEnv().root, "new-cache-dir", "sub");
    writeDocument(join(dir, "test.json"), document());
    expect(statSync(join(dir, "test.json")).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });

  test("refuses a symlinked command cache directory: throws, writes nothing, leaves target mode unchanged", () => {
    const { root } = tmpEnv();
    const target = join(root, "real-target");
    mkdirSync(target);
    chmodSync(target, 0o755);
    symlinkSync(target, join(root, "symlinked-cache"));

    expect(() => writeDocument(join(root, "symlinked-cache", "test.json"), document())).toThrow();
    expect(readdirSync(target)).toEqual([]);
    expect(statSync(target).mode & 0o777).toBe(0o755);
  });
});

describe("resolveCommandText cached render path and throttling", () => {
  /** A widget over a cache of its own that holds `cached`, at the time in `clock.now`. */
  function setUp(cached: CacheDocument | null = null, item: Partial<WidgetItem> = { refreshMs: 5_000 }, scriptPath: string | null = "/bin/cxstatusline") {
    const cacheDir = join(tmpEnv().root, "commands");
    const file = join(cacheDir, `${cacheKey("date", CWD)}.json`);
    if (cached) writeDocument(file, cached);
    const clock = { now: 100_000 };
    const runs: unknown[] = [];
    const spawns: { command: string; args: readonly string[]; options: unknown; unref: number }[] = [];
    const spawn = (command: string, args: readonly string[], options: unknown) => {
      const call = { command, args, options, unref: 0 };
      spawns.push(call);
      return { on: () => {}, unref: () => { call.unref += 1; } };
    };
    const context: RenderContext = {
      data: { payload_version: 1, session: { cwd: CWD } },
      now: new Date(0),
      terminalWidth: 80,
      isPreview: false,
      commandCacheDir: cacheDir,
    };
    const deps: CacheDeps = { spawn: spawn as unknown as CacheDeps["spawn"], scriptPath: scriptPath ?? undefined, now: () => clock.now };
    const show = (on = context) =>
      resolveCommandText({ id: "c", type: "custom-command", commandPath: "date", ...item }, on, (request) => {
        runs.push(request);
        return output("sync output\n");
      }, deps);
    return { cacheDir, file, clock, context, runs, spawns, show };
  }

  test("without refreshMs the command runs at once, and nothing is cached", () => {
    const { runs, spawns, show } = setUp(null, {});
    expect([show(), runs.length, spawns.length]).toEqual(["sync output", 1, 0]);
  });

  test("a new command shows [Loading], and is asked for once in a process of its own", () => {
    const { file, context, runs, spawns, show } = setUp();
    expect(show()).toBe("[Loading]");
    expect(runs).toEqual([]);
    expect(spawns).toEqual([{
      command: process.execPath,
      args: ["/bin/cxstatusline", "--internal-refresh-command", cacheKey("date", CWD)],
      options: { detached: true, stdio: "ignore", windowsHide: true },
      unref: 1,
    }]);
    const input = JSON.stringify({ ...context.data, terminal_width: 80 });
    expect(readDocument(file)).toEqual(document({ input }));

    const narrow = setUp();
    narrow.show({ ...narrow.context, terminalWidth: null });
    expect(readDocument(narrow.file)).toEqual(document({ input: JSON.stringify(context.data) }));
  });

  test("an answer that never comes turns [Loading] into [Error] after a minute, with one new try", () => {
    const { file, clock, spawns, show } = setUp();
    show();
    for (let i = 0; i < 5; i++) {
      clock.now += 5_000;
      expect([show(), spawns.length]).toEqual(["[Loading]", 1]);
    }
    clock.now = 165_000;
    for (let i = 0; i < 5; i++) {
      expect([show(), spawns.length]).toEqual(["[Error]", 2]);
      clock.now += 500;
    }
    expect(readDocument(file)).toMatchObject({ requestedAt: 165_000, failedAt: 165_000 });
  });

  test("fresh output is shown without a process, whatever is left of the render's time", () => {
    const { clock, context, spawns, show } = setUp(document({ result: output("fresh output\n"), producedAt: 100_000 }));
    clock.now = 105_000;
    takeBudget(context, RENDER_BUDGET_MS);
    expect([show(), spawns.length]).toEqual(["fresh output", 0]);
  });

  test("stale output stays while one refresh runs", () => {
    const { file, clock, spawns, show } = setUp(document({ result: output("old output\n"), producedAt: 100_000 }));
    clock.now = 106_000;
    for (let i = 0; i < 5; i++) {
      expect([show(), spawns.length]).toEqual(["old output", 1]);
      clock.now += 500;
    }
    expect(readDocument(file)).toMatchObject({ requestedAt: 106_000, result: { stdout: "old output\n" } });
  });

  test("output from the future is asked for again, once", () => {
    const { spawns, show } = setUp(document({ result: output("future output\n"), producedAt: 100_000 + 3_600_000 }));
    for (let i = 0; i < 10; i++) show();
    expect(spawns).toHaveLength(1);
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)("runs at once, within the render's time, when the cache cannot be written", () => {
    const parent = join(tmpEnv().root, "unwritable-parent");
    mkdirSync(parent);
    chmodSync(parent, 0o500);
    try {
      const { context, runs, show } = setUp();
      const unwritable = { ...context, commandCacheDir: join(parent, "cache", "commands") };
      expect([show(unwritable), runs.length]).toEqual(["sync output", 1]);
      expect(takeBudget(unwritable, 1000)).toBeLessThan(RENDER_BUDGET_MS);
    } finally {
      chmodSync(parent, 0o700);
    }
  });

  test("without a script to start, starts nothing and does not throw", () => {
    const { spawns, show } = setUp(null, { refreshMs: 5_000 }, null);
    expect([show(), spawns.length]).toEqual(["[Loading]", 0]);
  });

  test("benchmark: three cached 3-second commands render in under 200ms and nothing is run", () => {
    const cacheDir = join(tmpEnv().root, "commands");
    const now = Date.now();
    const commands = ["sleep 3 # 1", "sleep 3 # 2", "sleep 3 # 3"];
    for (const command of commands) {
      writeDocument(join(cacheDir, `${cacheKey(command, CWD)}.json`),
        document({ command, requestedAt: now, producedAt: now, result: output(`output of ${command}\n`) }));
    }
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      lines: [commands.map((commandPath, i) => ({ id: `item-${i}`, type: "custom-command", commandPath, refreshMs: 5000 }))],
    };
    let started = 0;
    const fail = (): never => { started += 1; throw new Error("nothing may run while the cache is fresh"); };
    const widget = getWidget("custom-command") as unknown as { runner: unknown };
    const saved = { runner: widget.runner, spawn: productionCacheDeps.spawn };
    widget.runner = fail;
    productionCacheDeps.spawn = fail as unknown as CacheDeps["spawn"];
    try {
      const start = performance.now();
      const [row] = renderStatusLines(settings, {
        data: { payload_version: 1, session: { cwd: CWD } },
        now: new Date(101_000),
        terminalWidth: 200,
        isPreview: false,
        commandCacheDir: cacheDir,
      });
      expect(performance.now() - start).toBeLessThan(200);
      for (const command of commands) expect(row).toContain(`output of ${command}`);
      expect(started).toBe(0);
    } finally {
      widget.runner = saved.runner;
      productionCacheDeps.spawn = saved.spawn;
    }
  });
});

test("a refresh process that cannot start does not crash the render", () => {
  // Counted at unref(), when the process is let go: scheduleRefresh would swallow a failed expect there.
  let listening = 0;
  const child = Object.assign(new EventEmitter(), { unref: () => { listening = child.listenerCount("error"); } });
  scheduleRefresh("0123456789abcdef", { spawn: (() => child) as unknown as CacheDeps["spawn"], scriptPath: "/bin/cxstatusline", now: () => 1000 });
  expect(listening).toBe(1);
  expect(() => child.emit("error", new Error("spawn ENOENT"))).not.toThrow();
});
