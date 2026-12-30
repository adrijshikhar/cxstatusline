/** Explicit native CLI suite. The only programs on PATH are in the disposable home. */
import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { version } from "../../package.json";
import { resolvePaths } from "../../src/paths";
import { tmpEnv } from "../helpers";
import { linkFakeCodex } from "./fake-launcher";

const binary = join(import.meta.dir, "../../rust/provider/target/release/cxstatusline");
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture(state: object = {}) {
  const { env, root } = tmpEnv("native cli ");
  roots.push(root);
  const paths = resolvePaths(env);
  mkdirSync(paths.codexHome);
  const fake = join(root, "fake.json");
  writeFileSync(fake, JSON.stringify(state));
  linkFakeCodex(join(env.PATH!, "codex"));
  const config = join(paths.codexHome, "config.toml");
  const staged = join(env.XDG_DATA_HOME!, "cxstatusline/bin", version, "cxstatusline");
  function run(...args: string[]) {
    const result = spawnSync(binary, args, {
      env: { ...env, TMPDIR: root, FAKE_CODEX_STATE: fake, GH_TOKEN: "PRIVATE_TEST_VALUE" },
      cwd: root, encoding: "utf8", timeout: 15_000,
    });
    if (result.error) throw result.error;
    expect(result.stdout + result.stderr).not.toContain("PRIVATE_TEST_VALUE");
    return result;
  }
  return { run, env, root, paths, config, staged, load: () => JSON.parse(readFileSync(fake, "utf8")) };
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

for (const state of [{ interrupt: true }, { managed: { status_line_provider: "default" } }, { unloadable: true }, { status: [] }]) {
  test(`restore exact bytes through config symlink on ${Object.keys(state)[0]}`, () => {
    const { run, root, config, paths } = fixture(state);
    const target = join(root, "real.toml");
    const bytes = '# comment\n{"unrelated":"PRIVATE_TEST_VALUE"}\n';
    writeFileSync(target, bytes, { mode: 0o640 });
    symlinkSync(target, config);
    expect(run("install").status).toBe("interrupt" in state ? 130 : 1);
    expect(lstatSync(config).isSymbolicLink()).toBe(true);
    expect(readFileSync(target, "utf8")).toBe(bytes);
    expect(statSync(target).mode & 0o777).toBe(0o640);
    expect(existsSync(paths.nativeStateFile)).toBe(false);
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
