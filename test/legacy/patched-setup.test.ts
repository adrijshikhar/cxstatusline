import { describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Runner } from "../../src/env";
import { hasPatchedSetup, runningProcesses } from "../../src/legacy/patched-setup";
import { resolvePaths, type Paths } from "../../src/paths";
import { tmpEnv } from "../helpers";
import { installHook, wrapperScript } from "./patched-build";

const GENERATION = "0.170.0-20261201T000000-aaaaaa";
const launcher = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { mode: 0o755 });
};
const codex = (path: string): void => launcher(path, "#!/bin/sh\necho codex-cli 0.180.0\n");
const programs = (...args: Parameters<typeof runningProcesses>) => runningProcesses(...args)?.map((p) => p.program) ?? null;

describe("hasPatchedSetup", () => {
  const fresh = (): Paths => resolvePaths(tmpEnv().env);
  const signs: readonly [string, (p: Paths) => void][] = [
    ["our launcher", (p) => launcher(p.wrapperPath, wrapperScript(p.patchedBin, "/cx"))],
    ["a pointer", (p) => { mkdirSync(p.libexecDir, { recursive: true }); symlinkSync("gone", p.currentGeneration); }],
    ["a generation", (p) => mkdirSync(join(p.generationsDir, GENERATION), { recursive: true })],
    ["the flat binary", (p) => { codex(p.patchedBin); }],
    ["our hook", (p) => { installHook(p.hooksFile, "/cx"); }],
    ["our entry in a hooks.json that cannot be parsed", (p) => { mkdirSync(p.codexHome, { recursive: true }); writeFileSync(p.hooksFile, `{ "statusMessage": "cxstatusline: checking Codex version" nope`); }],
  ];
  for (const [name, make] of signs) {
    test(`is true with only ${name}`, () => {
      const paths = fresh();
      make(paths);
      expect(hasPatchedSetup(paths)).toBe(true);
    });
  }
  test("is false for an empty home, a stock launcher and someone else's hook", () => {
    const paths = fresh();
    codex(paths.wrapperPath);
    mkdirSync(paths.codexHome, { recursive: true });
    writeFileSync(paths.hooksFile, JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: "/theirs" }] }] } }));
    expect(hasPatchedSetup(paths)).toBe(false);
  });
});

describe("runningProcesses", () => {
  test("asks ps for program paths on macOS", () => {
    const calls: string[] = [];
    const run: Runner = (cmd, args) => { calls.push(`${cmd} ${args.join(" ")}`); return { status: 0, stdout: "   12 /a b/codex\n    1 /sbin/launchd\n", stderr: "" }; };
    expect(programs(run, "darwin")).toEqual(["/a b/codex", "/sbin/launchd"]);
    expect(calls).toEqual(["ps -axo pid=,comm="]);
  });
  test("reads /proc/<pid>/exe on Linux, where ps gives only a name", () => {
    const { root } = tmpEnv();
    mkdirSync(join(root, "12"));
    mkdirSync(join(root, "13")); // a process whose exe we may not read
    mkdirSync(join(root, "self"));
    symlinkSync("/gen/bin/codex", join(root, "12", "exe"));
    symlinkSync("/never", join(root, "self", "exe"));
    const run: Runner = () => { throw new Error("must not run ps"); };
    expect(programs(run, "linux", root)).toEqual(["/gen/bin/codex"]);
  });
  test("falls back to the command line when /proc/<pid>/exe cannot be read", () => {
    const { root } = tmpEnv();
    mkdirSync(join(root, "14"));
    writeFileSync(join(root, "14", "cmdline"), "/gen/bin/codex\0--yolo\0");
    expect(programs(() => ({ status: 0, stdout: "", stderr: "" }), "linux", root)).toEqual(["/gen/bin/codex"]);
  });
  test("is null when the list cannot be read", () => {
    expect(programs(() => ({ status: 1, stdout: "", stderr: "" }), "darwin")).toBeNull();
    expect(programs(() => ({ status: 0, stdout: "", stderr: "" }), "linux", "/no/such/proc")).toBeNull();
  });
});
