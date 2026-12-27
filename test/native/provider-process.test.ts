/**
 * The built `cxstatusline provider` as Codex starts it: a Node process that lives for hours,
 * over real pipes, signals and child processes. HOME and PATH are throwaway.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Env } from "../../src/env";
import { resolvePaths } from "../../src/paths";
import { buildBundles } from "../../scripts/bundles";
import { CURRENT_VERSION } from "../../src/types/Settings";
import type { WidgetItem } from "../../src/types/Widget";
import { tmpEnv } from "../helpers";

setDefaultTimeout(60_000);

const NODE = Bun.which("node")!;
const FIXTURE = readFileSync(join(import.meta.dir, "..", "fixtures", "codex-snapshot-0.180.0.json"), "utf8");
const STATE = "com.openai/codex-statusline-state";
// Stamped into the build: a bundle without the constant would fall back to package.json's.
const BUILD_VERSION = "9.9.9-test";

let buildDir = "";
let BUNDLE = "";
const started: ChildProcess[] = [];

beforeAll(async () => {
  buildDir = mkdtempSync(join(tmpdir(), "cxstatusline-provider-build-"));
  // Without a package.json beside them, Node would not read the bundles as modules.
  writeFileSync(join(buildDir, "package.json"), '{"type":"module"}');
  await buildBundles(buildDir, { CXSTATUSLINE_VERSION: JSON.stringify(BUILD_VERSION) });
  BUNDLE = join(buildDir, "cxstatusline.js");
});
afterEach(() => {
  for (const child of started.splice(0)) child.kill("SIGKILL");
});
afterAll(() => rmSync(buildDir, { recursive: true, force: true }));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * An answer that waited for nothing, on a busy CI machine as well: 600 ms was seen there. What must
 * not be waited for takes 3 seconds or more.
 */
const PROMPT_MS = 1_500;

async function until(done: () => boolean, ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) throw new Error(`not done after ${ms} ms`);
    await sleep(20);
  }
}

/** A HOME with these widgets on the first line, and a repository for the threads to work in. */
function home(widgets?: readonly Partial<WidgetItem>[]) {
  const { env, root } = tmpEnv();
  const repo = join(root, "repo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  writeFileSync(join(repo, ".git", "HEAD"), "ref: refs/heads/main\n");
  mkdirSync(env.PATH!, { recursive: true });
  if (widgets) {
    const file = resolvePaths(env).settingsFile;
    mkdirSync(join(file, ".."), { recursive: true });
    const line = widgets.map((widget, i) => ({ id: String(i), ...widget }));
    writeFileSync(file, JSON.stringify({ version: CURRENT_VERSION, lines: [line], flexMode: "full" }));
  }
  return { env, root, repo };
}

function fakeGit(env: Env, body: string): void {
  writeFileSync(join(env.PATH!, "git"), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}

function snapshot(id: string, cwd: string) {
  const value = JSON.parse(FIXTURE);
  return { ...value, thread: { ...value.thread, id, workspace: { ...value.thread.workspace, cwd } } };
}

function provider(env: Env, nodeArgs: readonly string[] = [], script = BUNDLE) {
  const child = spawn(NODE, [...nodeArgs, script, "provider"], { env: env as NodeJS.ProcessEnv });
  started.push(child);
  const out = { stdout: "", stderr: "" };
  const waiting = new Map<number, (answer: any) => void>();
  let unfinished = "";
  let lastId = 0;
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    out.stdout += chunk;
    const lines = (unfinished + chunk).split("\n");
    unfinished = lines.pop()!;
    for (const line of lines) {
      const answer = JSON.parse(line);
      waiting.get(answer.id)?.(answer);
    }
  });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => { out.stderr += chunk; });
  const exited = new Promise<{ code: number | null; signal: string | null }>((resolve) => {
    child.on("exit", (code, signal) => resolve({ code, signal }));
  });
  const request = (method: string, params?: unknown): Promise<any> => {
    const id = ++lastId;
    const answer = new Promise<any>((resolve, reject) => {
      const late = setTimeout(() => reject(new Error(`no answer to ${method}; stderr: ${out.stderr}`)), 5_000);
      waiting.set(id, (value) => {
        clearTimeout(late);
        waiting.delete(id);
        resolve(value);
      });
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    return answer;
  };
  /** The footer's JSON text for one read, and how long it took. */
  const read = async (threadId: string, cwd: string): Promise<{ text: string; ms: number }> => {
    const from = performance.now();
    const answer = await request("resources/read", {
      uri: "ui://cxstatusline/footer",
      _meta: { [STATE]: snapshot(threadId, cwd) },
    });
    return { text: answer.result.contents[0].text, ms: performance.now() - from };
  };
  return { child, out, exited, request, read };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Resident memory in MB. */
function memoryOf(pid: number): number {
  const ps = spawnSync("/bin/ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" });
  return Number(ps.stdout.trim()) / 1024;
}

describe("cxstatusline provider", () => {
  it("answers the first read soon after starting", async () => {
    const { env, repo } = home();
    const from = performance.now();
    const server = provider(env);
    const { text } = await server.read("t1", repo);
    expect(performance.now() - from).toBeLessThan(2_000);
    expect(text).not.toContain("footer failed");
  });

  it("a slow repository never delays a read", async () => {
    const { env, repo } = home([{ type: "git-branch" }]);
    fakeGit(env, 'case "$*" in *symbolic-ref*) /bin/sleep 3; echo refs/heads/slow-branch;; *) exit 1;; esac');
    const server = provider(env);
    await server.request("ping");
    for (let i = 0; i < 5; i++) {
      for (const thread of ["t1", "t2"]) expect((await server.read(thread, repo)).ms).toBeLessThan(PROMPT_MS);
      await sleep(500);
    }
    let text = "";
    for (const end = Date.now() + 8_000; !text.includes("slow-branch") && Date.now() < end; await sleep(200)) {
      text = (await server.read("t1", repo)).text;
    }
    expect(text).toContain("slow-branch");
  });

  it("a command that hangs never delays a read", async () => {
    const { env, repo } = home([{ type: "custom-command", commandPath: "/bin/sleep 60" }]);
    const server = provider(env);
    await server.request("ping");
    for (let i = 0; i < 5; i++) {
      expect((await server.read("t1", repo)).ms).toBeLessThan(PROMPT_MS);
      await sleep(500);
    }
  });

  it("keeps answering after a background failure and an unhandled rejection", async () => {
    const { env, root, repo } = home([{ type: "custom-command", commandPath: "exit 3" }, { type: "git-branch" }]);
    fakeGit(env, "exit 128");
    // Makes the failures from inside the process: the product has no way to ask for them.
    const preload = join(root, "fail.mjs");
    writeFileSync(preload, `process.on("SIGUSR2", () => {
      Promise.reject(new Error("boom rejection"));
      setImmediate(() => { throw new Error("boom exception\\nsecond line"); });
    });`);
    const server = provider(env, ["--import", preload]);
    let text = "";
    for (const end = Date.now() + 5_000; !text.includes("[Exit: 3]") && Date.now() < end; await sleep(100)) {
      text = (await server.read("t1", repo)).text;
    }
    expect(text).toContain("[Exit: 3]");
    server.child.kill("SIGUSR2");
    await until(() => server.out.stderr.includes("boom exception"), 5_000);
    expect(server.out.stderr).toContain("cxstatusline provider: boom rejection\n");
    expect(server.out.stderr).toContain("cxstatusline provider: boom exception second line\n");
    expect((await server.read("t1", repo)).text).toContain("[Exit: 3]");
    expect(server.child.exitCode).toBeNull();
  });

  // Codex may stop reading our complaints. A report that fails must not become the next failure:
  // that loop answers reads all the same, while it burns a whole core.
  it("does not loop when nobody reads stderr", async () => {
    const { env, root, repo } = home();
    const preload = join(root, "fail.mjs");
    const looped = join(root, "looped");
    writeFileSync(preload, `import { writeFileSync } from "node:fs";
    process.on("uncaughtException", () => writeFileSync(${JSON.stringify(looped)}, ""));
    process.on("SIGUSR2", () => { Promise.reject(new Error("boom")); });`);
    const server = provider(env, ["--import", preload]);
    await server.request("ping");
    server.child.stderr.destroy();
    server.child.kill("SIGUSR2");
    await sleep(200);
    expect((await server.read("t1", repo)).ms).toBeLessThan(PROMPT_MS);
    expect(existsSync(looped)).toBe(false);
  });

  it("reports a render that fails on one stderr line, and still answers with a tree", async () => {
    const { env, root, repo } = home();
    // Makes the first render fail from inside: what a snapshot can break differs between Nodes.
    const preload = join(root, "fail.mjs");
    writeFileSync(preload, `import crypto from "node:crypto";
    import { syncBuiltinESMExports } from "node:module";
    const real = crypto.createHash;
    crypto.createHash = (...args) => {
      crypto.createHash = real;
      syncBuiltinESMExports();
      throw new Error("no hash");
    };
    syncBuiltinESMExports();`);
    const server = provider(env, ["--import", preload]);
    expect((await server.read("secret-thread", repo)).text).toContain("cxstatusline: footer failed");
    expect((await server.read("secret-thread", repo)).text).not.toContain("footer failed");
    server.child.stdin.end();
    expect(await server.exited).toEqual({ code: 0, signal: null });
    const lines = server.out.stdout.trimEnd().split("\n");
    expect(lines.map((line) => JSON.parse(line).jsonrpc)).toEqual(["2.0", "2.0"]);
    // Nothing of what Codex sent.
    expect(server.out.stderr).toBe("cxstatusline provider: footer failed: no hash\n");
  });

  it("reports what was thrown without printing it, whatever it is", async () => {
    const { env, root, repo } = home();
    const preload = join(root, "fail.mjs");
    writeFileSync(preload, `process.on("SIGUSR2", () => {
      Promise.reject({ token: "sk-secret-value" });
      const numbered = Object.assign(new Error(), { message: 42 });
      const unreadable = Object.assign(new Error(), { message: Object.create(null) });
      setImmediate(() => { throw numbered; });
      setImmediate(() => { throw unreadable; });
    });`);
    const server = provider(env, ["--import", preload]);
    await server.request("ping");
    server.child.kill("SIGUSR2");
    await until(() => server.out.stderr.split("\n").length > 3, 5_000);
    expect((await server.read("t1", repo)).text).not.toContain("footer failed");
    expect(server.out.stderr.split("\n").sort()).toEqual([
      "",
      "cxstatusline provider: 42",
      "cxstatusline provider: error with an unreadable message",
      "cxstatusline provider: non-Error object",
    ]);
  });

  it("stays alive without a HOME, and says that the footer failed", async () => {
    const { env, repo } = home();
    const server = provider({ ...env, HOME: undefined });
    for (let i = 0; i < 2; i++) {
      expect((await server.read("t1", repo)).text).toBe('"cxstatusline: footer failed, run cxstatusline doctor"');
    }
    const from = performance.now();
    server.child.stdin.end();
    expect(await server.exited).toEqual({ code: 0, signal: null });
    // Nothing is left to write, so nothing is waited for.
    expect(performance.now() - from).toBeLessThan(400);
    expect(server.out.stderr).toBe(
      "cxstatusline provider: footer failed: HOME is not set; cannot resolve cxstatusline paths\n",
    );
  });

  for (const how of ["closing stdin", "SIGTERM"] as const) {
    it(`ends on ${how} although nobody reads its answers`, async () => {
      const { env } = home();
      const child = spawn(NODE, [BUNDLE, "provider"], { env: env as NodeJS.ProcessEnv });
      started.push(child);
      const exited = new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
      // Far more than the pipe holds; stdout is never read.
      const requests = Array.from({ length: 5_000 }, (_, id) => JSON.stringify({ jsonrpc: "2.0", id, method: "tools/list" }));
      await new Promise((resolve) => child.stdin.write(`${requests.join("\n")}\n`, resolve));
      await sleep(500);
      const from = performance.now();
      if (how === "closing stdin") child.stdin.end();
      else child.kill(how);
      expect(await Promise.race([exited, sleep(3_000).then(() => "still running")])).toEqual({ code: 0, signal: null });
      expect(performance.now() - from).toBeLessThan(2_500);
    });
  }

  it("stdout holds nothing but JSON lines", async () => {
    const { env, repo } = home([{ type: "custom-command", commandPath: "echo noise; echo noise >&2" }]);
    const settings = resolvePaths(env).settingsFile;
    const server = provider(env);
    await server.request("initialize");
    await server.read("t1", repo);
    await sleep(300);
    writeFileSync(settings, "{ not json");
    server.child.stdin.write("{ not json\n");
    await server.read("t1", repo);
    await server.request("server/discover");
    server.child.stdin.end();
    expect(await server.exited).toEqual({ code: 0, signal: null });
    const lines = server.out.stdout.split("\n");
    expect(lines.pop()).toBe("");
    expect(lines).toHaveLength(5);
    for (const line of lines) expect(JSON.parse(line).jsonrpc).toBe("2.0");
  });

  for (const how of ["closing stdin", "SIGTERM", "SIGINT", "SIGHUP"] as const) {
    it(`ends cleanly on ${how}, leaving no child process`, async () => {
      const { env, root, repo } = home([{ type: "custom-command" }]);
      const pids = join(root, "pids");
      // The shell and what it started: both must go.
      const commandPath = `/bin/sleep 60 & echo $$ $! > ${pids}.new; /bin/mv ${pids}.new ${pids}; wait`;
      writeFileSync(
        resolvePaths(env).settingsFile,
        JSON.stringify({ version: CURRENT_VERSION, lines: [[{ id: "0", type: "custom-command", commandPath }]] }),
      );
      const server = provider(env);
      await server.read("t1", repo);
      await until(() => existsSync(pids), 3_000);
      const children = readFileSync(pids, "utf8").trim().split(" ").map(Number);
      expect(children.map(alive)).toEqual([true, true]);
      const from = performance.now();
      if (how === "closing stdin") server.child.stdin.end();
      else server.child.kill(how);
      expect(await server.exited).toEqual({ code: 0, signal: null });
      expect(performance.now() - from).toBeLessThan(2_500);
      await until(() => !children.some(alive), 3_000);
    });
  }

  it("memory stays level", async () => {
    // One row, so that the numbers below are the program's own. Three full rows add about 7 MB.
    const { env, repo } = home([{ type: "model" }, { type: "context-window" }, { type: "git-branch" }, { type: "git-changes" }]);
    const server = provider(env);
    const reads = async (from: number, to: number) => {
      for (let i = from; i < to; i++) await server.read(`thread-${i % 300}`, repo);
    };
    await reads(0, 200);
    const early = memoryOf(server.child.pid!);
    await reads(200, 10_000);
    const late = memoryOf(server.child.pid!);
    const bare = spawn(NODE, ["-e", "setInterval(() => {}, 1000)"], { env: env as NodeJS.ProcessEnv });
    started.push(bare);
    await sleep(500);
    const node = memoryOf(bare.pid!);
    console.log(
      `provider memory: ${early.toFixed(1)} MB after 200 reads, ${late.toFixed(1)} MB after 10000; bare node ${node.toFixed(1)} MB`,
    );
    // Counted over bare Node, whose own size differs by 12 MB between versions. ink and React,
    // or the rest of the CLI, would each add more than the room left here: 25 to 35 MB without them,
    // depending on the machine and the version, and about 49 MB with them.
    expect(early - node).toBeLessThan(40);
    expect(late - early).toBeLessThan(25);
    // What the footer may take on any Node we run on: up to 99.5 MB seen, on Node 26 in CI.
    expect(late).toBeLessThan(110);
  });

  it("gives the version of the build, as --version does", async () => {
    const { env } = home();
    const answer = await provider(env).request("initialize");
    expect(answer.result.serverInfo.version).toBe(BUILD_VERSION);
    const version = spawnSync(NODE, [BUNDLE, "--version"], { env: env as NodeJS.ProcessEnv, encoding: "utf8" });
    expect(version.stdout).toBe(`cxstatusline ${BUILD_VERSION}\n`);
  });

  it("runs from provider.js without loading the rest of the CLI", async () => {
    const { env, root, repo } = home();
    const coverage = join(root, "coverage");
    const server = provider({ ...env, NODE_V8_COVERAGE: coverage });
    await server.read("t1", repo);
    server.child.stdin.end();
    expect(await server.exited).toEqual({ code: 0, signal: null });
    const scripts: { url: string; functions: { functionName: string; ranges: { count: number }[] }[] }[] =
      readdirSync(coverage).flatMap((file) => JSON.parse(readFileSync(join(coverage, file), "utf8")).result);
    const script = (name: string) => scripts.find((entry) => entry.url.endsWith(`/${name}`))!;
    expect(script("provider.js")).toBeDefined();
    expect(script("main.js")).toBeUndefined();
  });

  it("starts through a link to cxstatusline.js, as a global install does", async () => {
    const { env, root, repo } = home();
    const link = join(root, "cxstatusline");
    symlinkSync(BUNDLE, link);
    const server = provider(env, [], link);
    expect((await server.read("t1", repo)).text).not.toContain("footer failed");
    expect(server.out.stderr).toBe("");
  });

  for (const [damage, content] of [["missing", null], ["cut short", "export {"], ["empty", ""]] as const) {
    it(`serves from main.js when provider.js is ${damage}`, async () => {
      const { env, root, repo } = home();
      const install = join(root, "install");
      mkdirSync(install);
      for (const file of ["package.json", "cxstatusline.js", "main.js"]) copyFileSync(join(buildDir, file), join(install, file));
      if (content !== null) writeFileSync(join(install, "provider.js"), content);
      const server = provider(env, [], join(install, "cxstatusline.js"));
      expect((await server.read("t1", repo)).text).toContain("GPT-5.6 Terra");
      expect(server.out.stderr).toStartWith("cxstatusline provider: provider.js did not load: ");
      expect(server.out.stderr.trimEnd().split("\n")).toHaveLength(1);
    });
  }
});
