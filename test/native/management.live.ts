/** Explicit native CLI suite. The only programs on PATH are in the disposable home. */
import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { version } from "../../package.json";
import { digest, host } from "../../scripts/native-package";
import { resolvePaths } from "../../src/paths";
import { tmpEnv } from "../helpers";
import { linkFakeCodex } from "./fake-launcher";

const binary = join(import.meta.dir, "../../rust/provider/target/release/cxstatusline");
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture(state: object = {}) {
  const { env: initial, root } = tmpEnv("native cli ");
  const env = { ...initial };
  roots.push(root);
  const paths = resolvePaths(env);
  mkdirSync(paths.codexHome);
  const fake = join(root, "fake.json");
  writeFileSync(fake, JSON.stringify({ toml: true, ...state }));
  linkFakeCodex(join(env.PATH!, "codex"));
  const config = join(paths.codexHome, "config.toml");
  const staged = join(env.XDG_DATA_HOME!, "cxstatusline/bin", version, "cxstatusline");
  function invoke(command: string, ...args: string[]) {
    const result = spawnSync(command, args, {
      env: { ...env, TMPDIR: root, FAKE_CODEX_STATE: fake, GH_TOKEN: "PRIVATE_TEST_VALUE" },
      cwd: root, encoding: "utf8", timeout: 15_000,
    });
    if (result.error) throw result.error;
    expect(result.stdout + result.stderr).not.toContain("PRIVATE_TEST_VALUE");
    return result;
  }
  const run = (...args: string[]) => invoke(binary, ...args);
  return { run, invoke, env, root, paths, config, staged, load: () => JSON.parse(readFileSync(fake, "utf8")) };
}

const other = { server: "other", tool: "statusline" };
test("asks before replacement, stages once, registers only a native command, and restores the previous selection", () => {
  const { run, config, paths, staged, load } = fixture({ config: { tui: { status_line_provider: other } } });
  expect(run("install").status).toBe(1);
  expect(existsSync(staged)).toBe(false);
  expect(run("install", "-y").status).toBe(0);
  expect(load().config.mcp_servers.cxstatusline).toMatchObject({ command: staged, args: ["provider"] });
  expect(readFileSync(config, "utf8")).not.toContain("PRIVATE_TEST_VALUE");
  expect(statSync(staged).mode & 0o777).toBe(0o700);
  const ino = statSync(staged).ino;
  expect(run("doctor").status).toBe(0);
  expect(run("install").status).toBe(0);
  expect(statSync(staged).ino).toBe(ino);
  expect(load().writes).toHaveLength(1);
  expect(run("revert").status).toBe(0);
  expect(load().config.tui.status_line_provider).toEqual(other);
  expect(existsSync(paths.nativeStateFile)).toBe(false);
  expect(run("revert").status).toBe(0);
});

test("revert and active update check structural ownership before starting Codex", () => {
  const { env, root, run, config } = fixture();
  const codex = join(env.PATH!, "codex");
  rmSync(codex); // The usual fixture launcher is a shared hard link.
  writeFileSync(codex, '#!/bin/sh\necho seen >> "$HOME/started"\nexit 1', { mode: 0o700 });
  const marker = join(root, "started");
  for (const source of ['[projects."/src/cxstatusline"]\ntrust_level = "trusted"', '# cxstatusline', '[broken']) {
    writeFileSync(config, source);
    expect(run("revert").status).toBe(source === "[broken" ? 1 : 0);
    expect(run("--internal-update-if-active").status).toBe(1);
    expect(readFileSync(config, "utf8")).toBe(source);
    expect(existsSync(marker)).toBe(false);
  }
  for (const source of ['[mcp_servers.cxstatusline]\ncommand="old"', '[tui]\nstatus_line_provider={server="cxstatusline",tool="statusline"}']) {
    writeFileSync(config, source);
    expect(run("revert").status).toBe(1);
    expect(existsSync(marker)).toBe(true);
    rmSync(marker);
  }
});

for (const registered of [false, true]) {
  test(`doctor and active update retain ${registered ? "explicit" : "default"} provider paths`, () => {
    const { env, root, run, config, load } = fixture();
    const layout = registered ? join(root, "profile") : join(root, ".config");
    const cache = registered ? join(root, "profile-cache") : join(root, ".cache");
    if (registered) Object.assign(env, { XDG_CONFIG_HOME: layout, XDG_CACHE_HOME: cache });
    else {
      delete env.XDG_CONFIG_HOME;
      delete env.XDG_CACHE_HOME;
    }
    expect(run("install").status).toBe(0);
    const before = load().config.mcp_servers.cxstatusline.env;
    const settings = join(layout, "cxstatusline/settings.json");
    const commands = join(cache, "cxstatusline/commands");
    mkdirSync(dirname(settings), { recursive: true });
    writeFileSync(settings, "{broken");
    mkdirSync(commands, { recursive: true });
    writeFileSync(join(commands, "a.json"), "{}");
    const shell = join(root, "caller");
    mkdirSync(join(shell, "cxstatusline"), { recursive: true });
    writeFileSync(join(shell, "cxstatusline/settings.json"), "{}");
    for (const value of [undefined, shell]) {
      if (value) Object.assign(env, { XDG_CONFIG_HOME: value, XDG_CACHE_HOME: value });
      else {
        delete env.XDG_CONFIG_HOME;
        delete env.XDG_CACHE_HOME;
      }
      const doctor = run("doctor");
      expect(doctor.stdout).toContain("Cannot read valid settings.json");
      expect(doctor.stdout).toContain("writable (1 entries)");
      writeFileSync(config, readFileSync(config, "utf8").replace("/bin/" + version + "/", "/bin/old/"));
      expect(run("--internal-update-if-active").status).toBe(0);
      expect(load().config.mcp_servers.cxstatusline.env).toEqual(before);
      expect(load().config.mcp_servers.cxstatusline.command).toContain("/bin/" + version + "/");
    }
    const saved = readFileSync(config, "utf8");
    env.CODEX_HOME = join(root, "second");
    mkdirSync(env.CODEX_HOME);
    expect(run("--internal-update-if-active").status).toBe(1);
    expect(readFileSync(config, "utf8")).toBe(saved);
  });
}

test("registration ignores empty and relative XDG directories", () => {
  const { env, run, load } = fixture();
  Object.assign(env, { XDG_CONFIG_HOME: "", XDG_CACHE_HOME: "." });
  expect(run("install").status).toBe(0);
  expect(load().config.mcp_servers.cxstatusline.env).toEqual({ CODEX_HOME: env.CODEX_HOME });
});

for (const state of [{ interrupt: true }, { managed: { status_line_provider: "default" } }, { status: [] }]) {
  test(`restore exact bytes through config symlink on ${Object.keys(state)[0]}`, () => {
    const { run, root, config, paths } = fixture(state);
    const target = join(root, "real.toml");
    const bytes = '# comment\nunrelated = "PRIVATE_TEST_VALUE"\n';
    writeFileSync(target, bytes, { mode: 0o640 });
    symlinkSync(target, config);
    expect(run("install").status).toBe("interrupt" in state ? 130 : 1);
    expect(lstatSync(config).isSymbolicLink()).toBe(true);
    expect(readFileSync(target, "utf8")).toBe(bytes);
    expect(statSync(target).mode & 0o777).toBe(0o640);
    expect(existsSync(paths.nativeStateFile)).toBe(false);
  });
}

for (const state of [{ afterWrite: 'model = "later"\n' }, { afterWrite: "# later\n" }, { noRevision: true }, { unloadable: true }]) {
  test(`preserves unverified changes through a symlink on ${state.afterWrite?.trim() ?? Object.keys(state)[0]}`, () => {
    const { run, root, config, paths } = fixture({ ...state, status: [] });
    const target = join(root, "real.toml");
    const original = '# comment\nunrelated = "PRIVATE_TEST_VALUE"\n';
    writeFileSync(target, original);
    symlinkSync(target, config);
    const result = run("install");
    expect(result.status).toBe(1);
    expect(lstatSync(config).isSymbolicLink()).toBe(true);
    const current = readFileSync(config, "utf8");
    expect(current).toContain(state.afterWrite ?? (state.unloadable ? "[broken" : "mcp_servers"));
    const backups = join(paths.stateDir, "backup");
    const backup = join(backups, readdirSync(backups)[0]!);
    expect(readFileSync(join(backup, "config.toml"), "utf8")).toBe(original);
    expect(result.stdout).toContain(backup);
    expect(result.stderr).toContain("left intact");
  });
}

test("an interrupted, unacknowledged write never restores over a concurrent invalid edit", () => {
  const { run, config } = fixture({ interrupt: true, competingEdit: "[edited" });
  expect(run("install").status).toBe(130);
  expect(readFileSync(config, "utf8")).toBe("[edited");
});

for (const link of [true, false]) {
  test(`never overwrites a conflicting ${link ? "link" : "file"} at the final provider path`, () => {
    const { run, root, config, staged } = fixture();
    mkdirSync(dirname(staged), { recursive: true });
    const existing = link ? join(root, "other") : staged;
    writeFileSync(existing, "existing", { mode: 0o700 });
    if (link) symlinkSync(existing, staged);
    expect(run("install").status).toBe(1);
    expect(readFileSync(existing, "utf8")).toBe("existing");
    expect(existsSync(config)).toBe(false);
  });
}

test("a patched launcher stays in place until consent and is reverted only via the pinned legacy command", () => {
  const { run, env, paths, root } = fixture({ config: { tui: { status_line_provider: other } } });
  mkdirSync(paths.binDir, { recursive: true });
  writeFileSync(paths.wrapperPath, "#!/bin/sh\n# cxstatusline-wrapper v2\nexit 2\n", { mode: 0o700 });
  writeFileSync(join(env.PATH!, "npx"), `#!/bin/sh
[ "$*" = "--yes cxstatusline@0.26.0 revert" ] && [ "$npm_config_engine_strict" = false ] || exit 1
/bin/mv "$HOME/.local/bin/codex" "$HOME/removed"`, { mode: 0o700 });
  expect(run("install").status).toBe(1);
  expect(existsSync(paths.wrapperPath)).toBe(true);
  expect(run("install", "-y").status).toBe(0);
  expect(existsSync(join(root, "removed"))).toBe(true);
});

test("imports compact layouts, refuses commands without terminal consent and preserves exact undo through links", () => {
  const { run, paths, root } = fixture();
  const target = join(root, "dotfiles");
  mkdirSync(paths.configDir, { recursive: true });
  writeFileSync(target, "broken but private", { mode: 0o600 });
  symlinkSync(target, paths.settingsFile);
  const layout = '{"lines":[["model","separator","new-widget"]]}';
  const command = JSON.stringify({ lines: [[{ type: "custom-command", commandPath: "echo test\u001b[2K" }]] });
  expect(run("import", "--undo", "-y").status).toBe(2);
  expect(run("import", command, "-y").status).toBe(1);
  expect(readFileSync(target, "utf8")).toBe("broken but private");
  const imported = run("import", layout, "-y");
  expect(imported.status).toBe(0);
  expect(imported.stdout).toContain("Model:");
  expect(imported.stdout).toContain("new-widget");
  const result = readFileSync(target, "utf8");
  expect(JSON.parse(result).lines[0]).toHaveLength(1);
  expect(run("import", layout).status).toBe(0);
  expect(run("import", "--undo").status).toBe(0);
  expect(readFileSync(target, "utf8")).toBe("broken but private");
  expect(run("import", "--undo").status).toBe(0);
  expect(lstatSync(paths.settingsFile).isSymbolicLink()).toBe(true);
  expect(readFileSync(target, "utf8")).toBe(result);
});

test("an interrupted import retains the previous layout and its recovery copy", () => {
  const { run, paths } = fixture();
  mkdirSync(paths.configDir, { recursive: true });
  const previous = paths.settingsFile + ".previous";
  writeFileSync(paths.settingsFile, "current");
  writeFileSync(previous, "old");
  writeFileSync(previous + ".recovery", "older");
  expect(run("import", "--undo").status).toBe(1);
  expect(readFileSync(paths.settingsFile, "utf8")).toBe("current");
  expect(readFileSync(previous, "utf8")).toBe("old");
  expect(readFileSync(previous + ".recovery", "utf8")).toBe("older");
});

function mockUpdates({ env, root }: ReturnType<typeof fixture>) {
  writeFileSync(join(env.PATH!, "npm"), '#!/bin/sh\necho npm > "$HOME/npm-ran"\nexit 1', { mode: 0o755 });
  writeFileSync(join(env.PATH!, "curl"), `#!/bin/sh
set -eu
while [ "$#" -gt 0 ]; do
  case "$1" in
    -o) shift; output=$1 ;;
    https://registry.npmjs.org/cxstatusline/latest) echo '{"version":"999.0.0"}'; exit ;;
    https://github.com/adrijshikhar/cxstatusline/releases/download/v999.0.0/*)
      /bin/cp "$HOME/\${1##*/}" "$output"; exit ;;
  esac
  shift
done
exit 1`, { mode: 0o755 });
  return () => expect(existsSync(join(root, "npm-ran"))).toBe(false);
}

test("Homebrew uses its stable opt link and never sends standalone copies to npm", () => {
  const machine = fixture();
  const check = mockUpdates(machine);
  const { invoke, root } = machine;
  const cellar = join(root, "Cellar/cxstatusline");
  const installed = join(cellar, version, "bin/cxstatusline");
  const opt = join(root, "opt/cxstatusline");
  const next = join(cellar, "999.0.0/bin/cxstatusline");
  mkdirSync(dirname(installed), { recursive: true });
  mkdirSync(dirname(next), { recursive: true });
  mkdirSync(dirname(opt));
  mkdirSync(join(root, "bin"));
  cpSync(binary, installed);
  cpSync(binary, join(root, "unmanaged"));
  expect(invoke(join(root, "unmanaged"), "update").stderr).toContain("Unmanaged copy");
  expect(invoke(installed, "update").status).toBe(1);
  symlinkSync(join(cellar, version), opt);
  writeFileSync(next, '#!/bin/sh\necho "cxstatusline 999.0.0"', { mode: 0o755 });
  writeFileSync(join(root, "bin/brew"), `#!/bin/sh
[ "$*" = "upgrade adrijshikhar/tap/cxstatusline" ] || exit 1
/bin/rm "$HOME/opt/cxstatusline"
/bin/ln -s "$HOME/Cellar/cxstatusline/999.0.0" "$HOME/opt/cxstatusline"`, { mode: 0o755 });
  expect(invoke(installed, "update").status).toBe(1);
  symlinkSync(join(root, "bin/brew"), join(machine.env.PATH!, "brew"));
  expect(invoke(join(opt, "bin/cxstatusline"), "update").status).toBe(0);
  expect(statSync(join(opt, "bin/cxstatusline")).ino).toBe(statSync(next).ino);
  check();
});

function standaloneUpdate(machine: ReturnType<typeof fixture>, future: string) {
  const { root, invoke, env } = machine;
  const check = mockUpdates(machine);
  for (const name of ["uname", "grep", "mkdir", "mktemp", "rm", "awk", "tar", "gzip", "od", "tr", "chmod", "cat", "mv", "shasum"]) {
    symlinkSync(Bun.which(name, { PATH: "/usr/bin:/bin" })!, join(env.PATH!, name));
  }
  const archive = `cxstatusline-999.0.0-${host}.tar.gz`;
  const packed = spawnSync("tar", ["-czf", join(root, archive), "cxstatusline"], { cwd: dirname(future) });
  expect(packed.status).toBe(0);
  writeFileSync(join(root, "SHA256SUMS"), digest(join(root, archive)) + "  " + archive + "\n");
  const cli = join(root, ".local/bin/cxstatusline");
  mkdirSync(dirname(cli), { recursive: true });
  cpSync(binary, cli);
  writeFileSync(join(dirname(cli), ".cxstatusline.sha256"), digest(cli) + "\n");
  expect(invoke(cli, "update", "--check").status).toBe(0);
  expect(digest(cli)).toBe(digest(binary));
  const updated = invoke(cli, "update");
  if (updated.status !== 0) throw new Error(updated.stderr);
  expect(digest(cli)).toBe(digest(future));
  check();
}

test("a native downgrade reuses the original executable and preserves the pre-install selection", () => {
  const machine = fixture({ config: { tui: { status_line_provider: other } } });
  const { run, invoke, root, staged, load } = machine;
  const dir = join(root, "build");
  for (const path of ["rust/provider/src", "rust/provider/build.rs", "rust/provider/Cargo.toml", "rust/provider/Cargo.lock", "src/default-settings.json", "website/public/install.sh"]) {
    cpSync(join(import.meta.dir, "../..", path), join(dir, path), { recursive: true });
  }
  // Compile the same sources at a synthetic future version. Keep the two Cargo
  // target folders independent so neither build can replace the other's binary.
  writeFileSync(join(dir, "package.json"), '{"version":"999.0.0"}');
  const target = join(dir, "target");
  const built = spawnSync("cargo", ["build", "--offline", "--locked", "--config", "profile.dev.debug=0", "--manifest-path", "rust/provider/Cargo.toml", "--target-dir", target],
    { cwd: dir, encoding: "utf8", timeout: 180_000 });
  if (built.status !== 0) throw new Error(built.stderr || built.error?.message);
  expect(run("install", "--yes").status).toBe(0);
  const original = statSync(staged).ino;
  standaloneUpdate(machine, join(target, "debug/cxstatusline"));
  const newer = load().config.mcp_servers.cxstatusline.command;
  expect(newer).toContain("/999.0.0/");
  expect(run("install").status).toBe(0);
  expect(statSync(staged).ino).toBe(original);
  expect(load().config.mcp_servers.cxstatusline.command).toBe(staged);
  expect(invoke(newer, "--version").stdout).toContain("999.0.0");
  expect(run("revert").status).toBe(0);
  expect(load().config.tui.status_line_provider).toEqual(other);
}, 240_000);

test("a stock daemon selected before retry protects both its installation and the old releases", () => {
  const { run, paths } = fixture();
  const daemon = join(paths.codexHome, "packages/app-server-daemon");
  const patched = join(daemon, "releases/old");
  const stock = join(daemon, "releases/stock");
  const current = join(daemon, "current");
  mkdirSync(patched, { recursive: true });
  mkdirSync(stock);
  writeFileSync(join(patched, "installation.json"), '{"provenance":{"cxVersion":"0.26.0"}}');
  writeFileSync(join(stock, "installation.json"), '{"provenance":{}}');
  symlinkSync(patched, current);
  rmSync(current);
  symlinkSync(stock, current);
  expect(run("install").status).toBe(0);
  expect(statSync(current).ino).toBe(statSync(stock).ino);
  expect(existsSync(join(patched, "installation.json"))).toBe(true);
  expect(existsSync(join(stock, "installation.json"))).toBe(true);
});

test("doctor diagnoses a stale JS registration, old daemon and unwritable cache without running configured commands", () => {
  const { run, paths, root } = fixture({
    config: {
      tui: { status_line_provider: { server: "cxstatusline", tool: "statusline" } },
      mcp_servers: { cxstatusline: { command: "PRIVATE_TEST_VALUE", args: ["PRIVATE_TEST_VALUE.js", "provider"] } },
    },
    daemon: { backend: "pid", appServerVersion: "0.154.0" },
  });
  mkdirSync(dirname(paths.commandCacheDir), { recursive: true });
  writeFileSync(paths.commandCacheDir, "blocked");
  mkdirSync(paths.configDir, { recursive: true });
  writeFileSync(paths.settingsFile, JSON.stringify({ version: 3, lines: [[{ type: "custom-command", id: "0", commandPath: "/usr/bin/touch ran" }]] }));
  const result = run("doctor");
  expect(result.status).toBe(1);
  expect(result.stdout).toContain("previous JavaScript provider");
  expect(result.stdout).toContain("background server is older");
  expect(result.stdout).toContain("Cannot read or write the command cache");
  expect(result.stdout).toContain("Summary:");
  expect(existsSync(join(root, "ran"))).toBe(false);
});

test("doctor refuses a wrong native registration and reports a broken layout separately", () => {
  const { run, paths } = fixture({ config: { mcp_servers: { cxstatusline: { command: "PRIVATE_TEST_VALUE", args: ["provider"] } } } });
  mkdirSync(paths.configDir, { recursive: true });
  writeFileSync(paths.settingsFile, "{broken");
  const result = run("doctor");
  expect(result.status).toBe(1);
  expect(result.stdout).toContain("registered native path");
  expect(result.stdout).toContain("settings.json");
});
