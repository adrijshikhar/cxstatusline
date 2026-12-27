/**
 * The built dist/cxstatusline.js, which only picks the file to load: npm's bin, old launchers and
 * Codex's configuration all point at it, so it has to hold up when the files beside it do not.
 */
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildBundles } from "../../scripts/bundles";
import { tmpEnv } from "../helpers";

setDefaultTimeout(60_000);

const NODE = Bun.which("node")!;
const DAMAGED = "cxstatusline: this cxstatusline installation is damaged, reinstall it with npm install -g cxstatusline";

let buildDir = "";

beforeAll(async () => {
  buildDir = mkdtempSync(join(tmpdir(), "cxstatusline-starter-"));
  writeFileSync(join(buildDir, "package.json"), '{"type":"module"}');
  await buildBundles(buildDir, { CXSTATUSLINE_VERSION: '"9.9.9-test"' });
});
afterAll(() => rmSync(buildDir, { recursive: true, force: true }));

function run(script: string, args: readonly string[], nodeArgs: readonly string[] = [], input = "") {
  const { env } = tmpEnv();
  return spawnSync(NODE, [...nodeArgs, script, ...args], { env: env as NodeJS.ProcessEnv, encoding: "utf8", input });
}

/** An install of the starter alone, with `main.js` as given: null leaves it out. */
function installWith(main: string | null): string {
  const dir = mkdtempSync(join(buildDir, "install-"));
  for (const file of ["package.json", "cxstatusline.js"]) copyFileSync(join(buildDir, file), join(dir, file));
  if (main !== null) writeFileSync(join(dir, "main.js"), main);
  return join(dir, "cxstatusline.js");
}

describe("dist/cxstatusline.js", () => {
  it("is a few lines with nothing but Node's own modules", () => {
    const starter = readFileSync(join(buildDir, "cxstatusline.js"), "utf8");
    expect(starter).toStartWith("#!/usr/bin/env node\n");
    expect(starter.split("\n").length).toBeLessThan(60);
    for (const [, from] of starter.matchAll(/^import .* from "([^"]+)";$/gm)) expect(from).toStartWith("node:");
  });

  it("finds the files beside itself when started through a link from elsewhere", () => {
    const bin = join(buildDir, "bin");
    mkdirSync(bin);
    const link = join(bin, "cxstatusline");
    symlinkSync(join(buildDir, "cxstatusline.js"), link);
    // With the flag Node keeps the link's own address for the module.
    for (const flags of [[], ["--preserve-symlinks-main"]]) {
      const result = run(link, ["--version"], flags);
      expect([result.stdout, result.stderr]).toEqual(["cxstatusline 9.9.9-test\n", ""]);
    }
    expect(run(link, ["render"], [], '{"payload_version":1}').status).toBe(0);
  });

  /** Ways main.js can fail to load: only a new install helps. */
  const damaged = [
    ["missing", null],
    ["cut short", "export {"],
    ["empty", ""],
    ["cut short between two statements", "const argv = process.argv.slice(2);\n"],
  ] as const;

  for (const [damage, content] of damaged) {
    it(`ends the hook with 0 when main.js is ${damage}`, () => {
      const result = run(installWith(content), ["hook"]);
      expect([result.status, result.stderr]).toEqual([0, ""]);
      expect(JSON.parse(result.stdout).systemMessage).toContain("installation is damaged");
    });

    it(`gives one line and exit 1 to other commands when main.js is ${damage}`, () => {
      const starter = installWith(content);
      for (const args of [["--version"], ["render"], ["upgrade"], ["hook", "install"], []]) {
        const result = run(starter, args);
        expect([result.status, result.stdout]).toEqual([1, ""]);
        expect(result.stderr).toStartWith(DAMAGED);
        expect(result.stderr.trimEnd().split("\n")).toHaveLength(1);
      }
    });
  }

  // As from a deleted working directory: a new install would not help.
  const CWD_GONE = "ENOENT: process.cwd failed with error no such file or directory, uv_cwd";
  const failing = () => installWith(`throw Object.assign(new Error(${JSON.stringify(CWD_GONE)}), { code: "ENOENT" });`);

  it("reports an error from running main.js as it is, without advising a reinstall", () => {
    const result = run(failing(), ["render"]);
    expect([result.status, result.stdout, result.stderr]).toEqual([1, "", `cxstatusline: ${CWD_GONE}\n`]);
    const hook = run(failing(), ["hook"]);
    expect([hook.status, hook.stderr]).toEqual([0, ""]);
    expect(JSON.parse(hook.stdout)).toEqual({ systemMessage: `cxstatusline hook error: ${CWD_GONE}` });
  });

  it("ends the hook with 0 when the starter itself fails", () => {
    // Only the starter asks for the real path of a URL, so only it fails.
    const preload = join(buildDir, "no-realpath.mjs");
    writeFileSync(preload, `import fs from "node:fs";
      import { syncBuiltinESMExports } from "node:module";
      const real = fs.realpathSync;
      fs.realpathSync = (path, ...rest) => {
        if (path instanceof URL) throw new Error("boom");
        return real(path, ...rest);
      };
      syncBuiltinESMExports();`);
    const starter = join(buildDir, "cxstatusline.js");
    const hook = run(starter, ["hook"], ["--import", preload]);
    expect([hook.status, hook.stderr]).toEqual([0, ""]);
    expect(JSON.parse(hook.stdout)).toEqual({ systemMessage: "cxstatusline hook error: boom" });
    const other = run(starter, ["--version"], ["--import", preload]);
    expect([other.status, other.stderr]).toEqual([1, "cxstatusline: boom\n"]);
  });

  it("keeps the old hook quiet and successful, whatever it is given", () => {
    const script = join(buildDir, "cxstatusline.js");
    const hook = (env: Record<string, string | undefined>, shell: string) =>
      spawnSync("/bin/sh", ["-c", `exec '${NODE}' '${script}' hook ${shell}`], { env: env as NodeJS.ProcessEnv, encoding: "utf8" });
    const { env } = tmpEnv();
    for (const given of [env, {}, { HOME: "/dev/null/no-home" }]) {
      for (const stdin of ["</dev/null", "<&-"]) {
        const result = hook(given, stdin);
        expect([result.status, result.stdout, result.stderr]).toEqual([0, "", ""]);
      }
    }
  });

  it("prints doctor without colours into a pipe", () => {
    const result = run(join(buildDir, "cxstatusline.js"), ["doctor"]);
    expect([result.status, result.stderr]).toEqual([1, ""]);
    expect(result.stdout).toContain("no Codex");
    expect(result.stdout).not.toContain("\x1b");
  });
});
