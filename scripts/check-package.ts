import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import pkg from "../package.json";
import { host, platforms, relative, verify, type RecordFile } from "./native-package";

const root = resolve(import.meta.dir, "..");
export function assertPackageFiles(files: string[], expected: string[] = platforms): void {
  const required = ["package.json", "README.md", "LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.md",
    "dist/cxstatusline.cmd", "dist/cxstatusline.js", "scripts/preinstall.cjs", "dist/manifest.json", "dist/THIRD_PARTY_LICENSES.txt", ...expected.map(p => "dist/" + relative(p))];
  for (const file of required) if (!files.includes(file)) throw new Error("package missing " + file);
  for (const file of files) if (!required.includes(file)) throw new Error("unexpected packaged file: " + file);
  if (files.length !== required.length) throw new Error("duplicate packaged file");
}

if (import.meta.main) {
  const temporary = mkdtempSync(join(tmpdir(), "cx-package-"));
  const windows = process.platform === "win32";
  const systemRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT;
  const env = {
    COMSPEC: windows ? join(systemRoot!, "System32", "cmd.exe") : undefined, PATHEXT: process.env.PATHEXT, LOCALAPPDATA: join(temporary,"local"),
    APPDATA: join(temporary,"roaming"), npm_config_cache: join(temporary,"npm-cache"),
    PATH: process.env.PATH, HOME: temporary, USERPROFILE: temporary, SYSTEMROOT: systemRoot,
    TMPDIR: temporary, TEMP: temporary, TMP: temporary, CODEX_HOME: join(temporary, "codex"),
    XDG_CACHE_HOME: join(temporary, "cache"), XDG_CONFIG_HOME: join(temporary, "config"),
    XDG_DATA_HOME: join(temporary, "data"), XDG_STATE_HOME: join(temporary, "state"),
  };
  function execute(command: string, args: string[], cwd: string, input?: string, noPath = false) {
    // Invoke npm's real batch shim through cmd.exe. Only fixed commands and
    // arguments are passed to the shell, with spaces confined to the cwd.
    const batch = windows && command.endsWith(".cmd");
    return spawnSync(batch ? env.COMSPEC! : command, batch ? ["/d", "/c", command, ...args] : args, {
      cwd, input, encoding: "utf8", timeout: 120_000,
      env: noPath ? { ...env, PATH: join(temporary, "empty") } : env,
    });
  }
  function run(command: string, args: string[], cwd = temporary, input?: string, expected = 0, noPath = false): string {
    const result = execute(command, args, cwd, input, noPath);
    if (result.error || result.status !== expected || (args.at(-1) === "provider" && result.stderr !== "")) {
      throw new Error(`${command} ${args.join(" ")} failed: ${result.error ?? result.stderr}`);
    }
    return result.stdout;
  }
  const expected = process.argv.includes("--all") ? platforms : [host];
  const head = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", cwd: root }).stdout?.trim() || null;
  function check(prefix: string) {
    const dist = join(prefix, "node_modules/cxstatusline/dist");
    const manifest = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8")) as {
      version: string; commit: string | null; binaries: RecordFile[]; dirty: boolean;
    };
    if (manifest.version !== pkg.version || manifest.commit !== head ||
        (expected.length > 1 && (!head || manifest.dirty)) || manifest.binaries.length !== expected.length) {
      throw new Error("Incorrect package provenance");
    }
    expected.forEach((platform, i) => verify(manifest.binaries[i]!, platform, head, join(dist, relative(platform))));
    const cli = join(dist, "cxstatusline.js");
    const binary = join(dist, relative(host));
    const input = '{"jsonrpc":"2.0","id":1,"method":"initialize"}\n';
    const bin = join("node_modules", ".bin", windows ? "cxstatusline.cmd" : "cxstatusline");
    const installed = windows ? bin : join(prefix, bin);
    if (!windows) {
      const link = join(prefix, "second link");
      symlinkSync(bin, link);
      if (run(link, ["--version"], temporary, "", 0, true).trim() !== "cxstatusline " + pkg.version) {
        throw new Error("relative symlink failed");
      }
    }
    for (const tool of ["node", "bun", binary, installed]) {
      const invoke = (args: string[], data?: string, status = 0) =>
        tool === binary || tool === installed
          ? run(tool, args, prefix, data, status, true)
          : run(tool, [cli, ...args], temporary, data, status);
      if (invoke(["--version"]).trim() !== "cxstatusline " + pkg.version) throw new Error("packed version mismatch");
      const output = invoke(["render"], '{"payload_version":1}');
      if (!output.trim() || output.trimEnd().split("\n").length > 3) throw new Error("invalid packed renderer output");
      invoke([], "", 2);
      if (invoke(["hook"], "{}") !== "") throw new Error("packed hook spoke on a clean machine");
      if (!invoke(["upgrade"]).includes("cxstatusline install")) throw new Error("invalid packed upgrade output");
      const info = JSON.parse(invoke(["provider"], input)).result?.serverInfo;
      if (info?.name !== pkg.name || info.version !== pkg.version) throw new Error("packed provider mismatch");
    }
    renameSync(binary, binary + ".missing");
    try {
      for (const failure of ["missing", "corrupt", "non-executable", "symlink"]) {
        if (failure === "corrupt") writeFileSync(binary, "broken executable", { mode: 0o755 });
        if (failure === "symlink") {
          if (windows) continue;
          rmSync(binary);
          symlinkSync(binary + ".missing", binary);
        }
        if (failure === "non-executable") {
          if (process.platform === "win32") continue;
          copyFileSync(binary + ".missing", binary);
          chmodSync(binary, 0o600);
        }
        for (const command of ["provider", "hook"]) {
          for (const result of [execute("node", [cli, command], temporary, input), execute(installed, [command], prefix, input, true)]) {
            if (result.status !== (command === "hook" ? 0 : 1) || result.signal || result.stdout !== "" ||
                !result.stderr.includes("native executable unavailable")) {
              throw new Error(`Unexpected response to ${failure} binary: ${result.status} ${result.error ?? result.stderr}`);
            }
          }
        }
      }
    } finally {
      rmSync(binary, { force: true });
      renameSync(binary + ".missing", binary);
    }
  }
  try {
    run("bun", ["pm", "pack", "--destination", temporary], root);
    const tarball = join(temporary, `cxstatusline-${pkg.version}.tgz`);
    assertPackageFiles(run("tar", ["-tf", tarball]).trim().split(/\r?\n/).map(f => f.replace(/^package\//, "")), expected);
    const managers = windows ? ["npm"] : ["bun", "npm"];
    for (const manager of managers) {
      const prefix = join(temporary, manager + " install");
      mkdirSync(prefix);
      writeFileSync(join(prefix, "package.json"), '{"private":true}');
      const args = manager === "npm" ? ["install", "--offline", "--no-audit", "--no-fund"] : ["add", "--no-cache"];
      if (windows) run("npm.cmd", [...args, "--ignore-scripts=false", "..\\cxstatusline-" + pkg.version + ".tgz"], prefix);
      else run(manager, [...args, "--ignore-scripts", tarball], prefix);
      check(prefix);
    }
    console.log("Package smoke passed for " + managers.join(" and ") + " including the installed command without Node.");
  } finally { rmSync(temporary, { recursive: true, force: true }); }
}
