import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MOVED, removedCommand } from "../src/commands/moved";
import { USAGE, main, type MainDeps } from "../src/main";
import { resolvePaths } from "../src/paths";
import { tmpEnv } from "./helpers";
import { hookEntry } from "./legacy/patched-build";

const golden = readFileSync(new URL("./fixtures/payload-v1.json", import.meta.url), "utf8");

function io(stdin: string, envOverride: Record<string, string> = {}) {
  const { env } = tmpEnv();
  const out: string[] = [];
  const err: string[] = [];
  return {
    io: {
      env: { ...env, ...envOverride },
      stdin: () => stdin,
      stdout: (s: string) => out.push(s),
      stderr: (s: string) => err.push(s),
      now: () => new Date("2026-09-02T12:00:00Z"),
    },
    out,
    err,
  };
}

describe("main", () => {
  test("bare cxstatusline opens the TUI", async () => {
    const t = io("");
    const calls: string[] = [];
    const tuiSpy = async (settingsPath: string): Promise<void> => { calls.push(settingsPath); };

    expect(await main([], t.io, { runTUI: tuiSpy })).toBe(0);
    expect(calls).toEqual([resolvePaths(t.io.env).settingsFile]);
  });
  test("render never opens the TUI", async () => {
    const t = io(golden, { NO_COLOR: "1" });
    const tuiSpy = async (): Promise<void> => { throw new Error("TUI must not run"); };

    expect(await main(["render"], t.io, { runTUI: tuiSpy })).toBe(0);
  });
  test("bare cxstatusline refuses a non-interactive stream", async () => {
    const t = io("");
    let called = false;

    expect(await main([], { ...t.io, isTTY: false }, { runTUI: async () => { called = true; } })).toBe(2);
    expect(called).toBe(false);
    expect(t.err.join("")).toContain("usage:");
  });
  test("render prints one to three lines and exits 0", async () => {
    const t = io(golden, { NO_COLOR: "1" });
    expect(await main(["render"], t.io)).toBe(0);
    expect(t.out).toHaveLength(1);
    expect(t.out[0]).toMatch(/^.*gpt-5-codex.*\n$/s);
    expect(t.err).toEqual([]);
  });
  test("render on a bad payload prints nothing on stdout and exits 2", async () => {
    const t = io('{"payload_version": 9}');
    expect(await main(["render"], t.io)).toBe(2);
    expect(t.out).toEqual([]);
    expect(t.err.join("")).toMatch(/payload_version 9/);
  });
  test("render with a malformed settings file still renders and warns on stderr", async () => {
    const t = io(golden, { NO_COLOR: "1" });
    const { mkdirSync, writeFileSync } = await import("node:fs");
    const { resolvePaths } = await import("../src/paths");
    const p = resolvePaths(t.io.env);
    mkdirSync(p.configDir, { recursive: true });
    writeFileSync(p.settingsFile, "{{");
    expect(await main(["render"], t.io)).toBe(0);
    expect(t.out).toHaveLength(1);
    expect(t.err.join("")).toMatch(/settings\.json/);
  });
  test("--version prints the version", async () => {
    const t = io("");
    expect(await main(["--version"], t.io)).toBe(0);
    expect(t.out[0]).toMatch(/^cxstatusline (dev|\d+\.\d+\.\d+)\n$/);
  });
  test("unknown subcommand exits 2 with usage on stderr", async () => {
    const t = io("");
    expect(await main(["frobnicate"], t.io)).toBe(2);
    expect(t.out).toEqual([]);
    expect(t.err.join("")).toMatch(/usage/i);
  });
});

describe("main(['hook']) always exits 0", () => {
  const patched = (hooksFile: string) => {
    mkdirSync(join(hooksFile, ".."), { recursive: true });
    writeFileSync(hooksFile, JSON.stringify({ hooks: { SessionStart: [hookEntry("/abs/cxstatusline")] } }));
  };
  const noContext: MainDeps = { context: () => { throw new Error("hook must not build a context"); } };

  test("a machine the patched build never touched: stdin is read, nothing is printed", async () => {
    const t = io("not json at all");
    let read = false;
    const stdin = () => { read = true; return "not json at all"; };
    expect(await main(["hook"], { ...t.io, stdin }, noContext)).toBe(0);
    expect([read, t.out, t.err]).toEqual([true, [], []]);
  });
  test("a patched setup is told to install", async () => {
    const t = io("");
    patched(resolvePaths(t.io.env).hooksFile);
    expect(await main(["hook"], t.io, noContext)).toBe(0);
    expect(t.out).toEqual([`${JSON.stringify({ systemMessage: MOVED })}\n`]);
  });
  test("without HOME it says nothing", async () => {
    const t = io("");
    expect(await main(["hook"], { ...t.io, env: { PATH: "/usr/bin" } }, noContext)).toBe(0);
    expect([t.out, t.err]).toEqual([[], []]);
  });
  test("`hook acquire` does nothing", async () => {
    const t = io("");
    expect(await main(["hook", "acquire"], t.io, noContext)).toBe(0);
    expect([t.out, t.err]).toEqual([[], []]);
  });
});

describe("commands that changed in 0.27.0", () => {
  for (const argv of [["upgrade"], ["upgrade", "--compile"], ["upgrade", "--force", "-y"], ["upgrade", "--whatever"]]) {
    test(`\`${argv.join(" ")}\` prints where to go and exits 0`, async () => {
      const t = io("");
      expect(await main(argv, t.io)).toBe(0);
      expect([t.out, t.err]).toEqual([[`${MOVED}\n`], []]);
    });
  }
  const removed = [
    "patch", "patch --force", "policy", "policy set manual", "hook install", "hook uninstall", "install --compile",
    "install --codex-version 0.180.0", "update --codex-version 0.180.0", "update --compile", "update --force", "update -y",
  ];
  for (const line of removed) {
    test(`\`${line}\` exits 2 and says what to use`, async () => {
      const t = io("");
      const context = (): never => { throw new Error("a removed command must not build a context"); };
      const install = async (): Promise<number> => { throw new Error("install must not run"); };
      const updateTool = async (): Promise<number> => { throw new Error("update must not run"); };
      const argv = line.split(" ");
      expect(await main(argv, t.io, { context, install, updateTool })).toBe(2);
      expect([t.out, t.err]).toEqual([[], [`${removedCommand(argv)}\n`]]);
      expect(t.err[0]).toContain("was removed in 0.27.0");
    });
  }
  test("help lists the commands there are, and no other", () => {
    const listed = [...USAGE.matchAll(/^  (\S+(?: command\))?)/gm)].map((m) => m[1]);
    expect(listed).toEqual(["(no command)", "render", "install", "update", "doctor", "revert", "--version"]);
    for (const gone of ["provider", "patch", "policy", "upgrade", "hook"]) expect(USAGE).not.toContain(gone);
  });
});

describe("main(['doctor'])", () => {
  test("exits 1 when a check is bad, and prints it with its fix", async () => {
    const t = io("");
    expect(await main(["doctor"], t.io)).toBe(1);
    expect(t.out.join("")).toContain("no Codex");
    expect(t.out.join("")).toMatch(/\n +Install Codex 0\.178\.0 or later/);
  });
  test("exits 0 when nothing is bad", async () => {
    const t = io("");
    const env = t.io.env;
    const state = join(env.HOME!, "fake-codex.json");
    const entry = { command: process.execPath, args: [join(import.meta.dir, "../src/cli.ts"), "provider"] };
    writeFileSync(state, JSON.stringify({
      config: { mcp_servers: { cxstatusline: entry }, tui: { status_line_provider: { server: "cxstatusline", tool: "statusline" } } },
    }));
    const codex = join(env.PATH!, "codex");
    mkdirSync(env.PATH!, { recursive: true });
    const fake = join(import.meta.dir, "fixtures/fake-codex.mjs");
    writeFileSync(codex, `#!/bin/sh\nFAKE_CODEX_STATE='${state}' exec '${process.execPath}' '${fake}' "$@"\n`);
    chmodSync(codex, 0o755);
    expect(await main(["doctor"], t.io)).toBe(0);
    expect(t.out.join("")).toContain("Codex sees the footer tool");
  }, 30_000);
});

describe("command dispatch", () => {
  test("`update` delegates to updateTool", async () => {
    const t = io("");
    let toolUpdateCalled = false;
    let toolUpdateFlags: readonly string[] = [];
    const updateTool = async (flags: readonly string[]) => {
      toolUpdateCalled = true;
      toolUpdateFlags = flags;
      return 0;
    };
    expect(await main(["update", "--check"], t.io, { updateTool })).toBe(0);
    expect(toolUpdateCalled).toBe(true);
    expect(toolUpdateFlags).toEqual(["--check"]);
  });
  test("`update` with unknown flags exits 2 with usage", async () => {
    const t = io("");
    expect(await main(["update", "--invalid-flag"], t.io)).toBe(2);
    expect(t.err.join("")).toMatch(/usage:/i);
  });
  for (const flag of [["--compiled"], ["--force"]]) {
    test(`install ${flag.join(" ")} is a usage error, not a default`, async () => {
      const t = io("");
      const install = async (): Promise<number> => { throw new Error("install must not run"); };
      expect(await main(["install", ...flag], t.io, { install })).toBe(2);
      expect(t.out).toEqual([]);
      expect(t.err.join("")).toMatch(/usage/i);
    });
  }
  for (const [flags, yes] of [[[], false], [["-y"], true], [["--yes"], true]] as const) {
    test(`install ${flags.join(" ")} runs with yes = ${yes}`, async () => {
      const t = io("");
      let seen: { yes: boolean; isTTY: boolean; home: string; script: string } | undefined;
      const install: NonNullable<MainDeps["install"]> = async (options, deps) => {
        seen = { yes: options.yes, isTTY: deps.isTTY, home: deps.paths.home, script: deps.script };
        return 7;
      };
      expect(await main(["install", ...flags], t.io, { install })).toBe(7);
      expect(seen).toEqual({ yes, isTTY: false, home: t.io.env.HOME!, script: realpathSync(process.argv[1]!) });
    });
  }
  test("install without Codex says so and touches nothing", async () => {
    const t = io("");
    expect(await main(["install"], t.io)).toBe(1);
    expect(t.out.join("")).toContain("cxstatusline needs Codex 0.178.0 or later");
    expect(existsSync(resolvePaths(t.io.env).stateDir)).toBe(false);
  });
  test("--internal-refresh-command is dispatched without reading stdin, produces no stdout, and is absent from USAGE", async () => {
    const t = io("");
    const throwingIo = {
      ...t.io,
      stdin: () => {
        throw new Error("stdin must not be read");
      },
    };
    // Missing key exits 2:
    expect(await main(["--internal-refresh-command"], throwingIo)).toBe(2);
    expect(t.out).toEqual([]);

    // Valid key with absent document exits 0:
    expect(await main(["--internal-refresh-command", "0123456789abcdef"], throwingIo)).toBe(0);
    expect(t.out).toEqual([]);

    expect(USAGE).not.toContain("--internal-refresh-command");
  });
});
