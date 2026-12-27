/**
 * What `install` and `revert` do to config.toml, in a stock Codex. Codex writes the file itself, and
 * for some layouts writes one it then cannot load: only the real program can show that.
 */
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { type InstallDeps, runInstall } from "../../src/commands/install";
import type { Runner } from "../../src/env";
import { openCodex } from "../../src/native/codex-client";
import { readNativeState } from "../../src/native/native-state";
import { changeConfig } from "../../src/native/config-change";
import { readSelection, type Selection, unregistrationEdits } from "../../src/native/registration";
import { resolvePaths } from "../../src/paths";
import { createHome, type Home, stockCodex } from "./harness";

const CLI = resolve(import.meta.dir, "../../src/cli.ts");
const KILLED = resolve(import.meta.dir, "fixtures/killed-install.ts");
const OURS = { server: "cxstatusline", tool: "statusline" };
const OTHER = '{ server = "other", tool = "footer" }';
const HEADER = "[mcp_servers.cxstatusline]\n";

interface Layout {
  readonly name: string;
  /** Null for no config.toml at all. */
  readonly toml: string | null;
  /** The table written inline, which Codex cannot write into: install must say so and change nothing. */
  readonly refused?: string;
  /** A comment that Codex's writer can and must leave in place. */
  readonly keeps?: string;
  readonly symlink?: boolean;
}

const LAYOUTS: readonly Layout[] = [
  { name: "blank line before an inline selection", toml: `[tui]\nanimations = false\n\nstatus_line_provider = ${OTHER}\n` },
  { name: "comment before an inline selection", toml: `[tui]\n# mine\nstatus_line_provider = ${OTHER}\nanimations = false\n` },
  { name: "dotted selection", toml: `# mine\ntui.status_line_provider = ${OTHER}\n` },
  { name: "default under a comment", toml: `[tui]\n# mine\nstatus_line_provider = "default"\n` },
  { name: "selection table", toml: `model = "x"\n\n# mine\n[tui.status_line_provider]\nserver = "other"\ntool = "footer"\n`, keeps: "# mine" },
  { name: "nothing of ours", toml: `# mine\nmodel = "x"\n`, keeps: "# mine" },
  { name: "inline server", toml: `[mcp_servers]\n# mine\ncxstatusline = { command = "old" }\n` },
  { name: "dotted server", toml: `# mine\nmcp_servers.cxstatusline.command = "old"\n` },
  { name: "server table", toml: `[mcp_servers.other]\ncommand = "a"\n\n# mine\n${HEADER}command = "old"\n`, keeps: "# mine" },
  { name: "inline env under our server's header", toml: `${HEADER}command = "old"\n# mine\nenv = { MINE = "1" }\n` },
  { name: "CRLF line ends", toml: `[tui]\r\n# mine\r\nstatus_line_provider = "default"\r\n` },
  { name: "comment after the value", toml: `[tui]\nstatus_line_provider = "default" # mine\n` },
  { name: "quoted keys", toml: `[tui]\n# mine\n"status_line_provider" = "default"\n` },
  { name: "quoted header", toml: `# mine\n["tui".'status_line_provider']\nserver = "other"\ntool = "footer"\n` },
  { name: "empty file", toml: "" },
  { name: "no final newline", toml: `[tui]\n# mine\nstatus_line_provider = "default"` },
  { name: "symlink", toml: `[tui]\n# mine\nstatus_line_provider = "default"\n`, symlink: true },
  { name: "no file", toml: null },
  { name: "inline tools under our server's header", toml: `${HEADER}command = "old"\n# mine\ntools = { statusline = { approval_mode = "approve" } }\n` },
  { name: "inline tui table", toml: `# mine\ntui = { animations = false }\n`, refused: "tui" },
  { name: "inline server list", toml: `# mine\nmcp_servers = { other = { command = "a" } }\n`, refused: "mcp_servers" },
];

type Obj = Record<string, unknown>;

/** Without empty tables, which Codex leaves behind when it removes a key. */
function pruned(value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const entries = Object.entries(value).map(([k, v]) => [k, pruned(v)] as const)
    .filter(([, v]) => !(typeof v === "object" && v !== null && Object.keys(v).length === 0));
  return Object.fromEntries(entries);
}

/** Everything in the file except what install sets. */
function theirs(toml: string): unknown {
  const config = Bun.TOML.parse(toml) as { tui?: Obj; mcp_servers?: Record<string, Obj> };
  delete config.tui?.status_line_provider;
  const server = config.mcp_servers?.cxstatusline;
  if (server) {
    for (const key of ["command", "args", "env_vars"]) delete server[key];
    const env = (server.env ?? {}) as Obj;
    for (const key of ["CODEX_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME"]) delete env[key];
  }
  return pruned(config);
}

function prepare(codex: string, layout: Layout) {
  const home: Home = createHome();
  const file = join(home.codexHome, "config.toml");
  if (layout.toml !== null) {
    const real = layout.symlink ? join(home.root, "dotfiles", "codex.toml") : file;
    mkdirSync(dirname(real), { recursive: true });
    writeFileSync(real, layout.toml);
    chmodSync(real, 0o640);
    if (layout.symlink) symlinkSync(real, file);
  }
  const env: Record<string, string> = { ...home.env, PATH: `${dirname(codex)}:${home.env.PATH}` };
  const paths = resolvePaths(env);
  const said: string[] = [];
  const run: Runner = (cmd, args, opts) => {
    const r = spawnSync(cmd, [...args], { encoding: "utf8", env, timeout: opts?.timeoutMs });
    return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
  };
  const deps: InstallDeps = {
    env, paths, run, script: CLI, node: process.execPath, isTTY: false,
    say: (line) => { said.push(line); },
    ask: async () => false,
    openCodex,
  };
  const loads = () => spawnSync(codex, ["features", "list"], { env }).status === 0;
  const text = () => (existsSync(file) ? readFileSync(file, "utf8") : null);
  return { home, file, env, paths, said, deps, loads, text };
}

/** Fails after Codex has written, the way a Codex that will not show the footer does. */
const failingAfterWrite: InstallDeps["openCodex"] = async (bin, env, timeout) => {
  const client = await openCodex(bin, env, timeout);
  return {
    close: client.close,
    request: async (method, params) => {
      if (method === "experimentalFeature/list") throw new Error("made to fail");
      return client.request(method, params);
    },
  };
};

/** What `revert` will do, through the same helper. */
async function revert(codex: string, env: NodeJS.ProcessEnv, previous: Selection | null): Promise<void> {
  const open = () => openCodex(codex, env);
  const writer = await open();
  try {
    const result = await changeConfig({
      writer, open,
      edits: await unregistrationEdits(writer, previous),
      check: async (fresh) => {
        const left = JSON.stringify(await readSelection(fresh));
        return left === JSON.stringify(previous) ? null : `the selection is ${left}`;
      },
    });
    expect(result).toEqual({ ok: true });
  } finally {
    await writer.close();
  }
}

async function checkFailedInstall(codex: string, layout: Layout): Promise<void> {
  const h = prepare(codex, layout);
  try {
    expect(await runInstall({ yes: true }, { ...h.deps, openCodex: failingAfterWrite })).toBe(1);
    expect(h.text()).toBe(layout.toml);
    if (layout.toml !== null) expect(statSync(h.file).mode & 0o777).toBe(0o640);
    if (layout.symlink) expect(lstatSync(h.file).isSymbolicLink()).toBe(true);
    expect(h.loads()).toBe(true);
    expect(existsSync(h.paths.nativeStateFile)).toBe(false);
  } finally {
    await h.home.remove();
  }
}

async function checkInstallAndRevert(codex: string, layout: Layout): Promise<void> {
  const h = prepare(codex, layout);
  try {
    const status = await runInstall({ yes: true }, h.deps);
    expect(h.loads()).toBe(true);
    if (layout.refused) {
      expect(status).toBe(1);
      expect(h.text()).toBe(layout.toml);
      expect(h.said).toEqual([`\`${layout.refused}\` is written as one inline table in ${h.file}. Write it as a \`[${layout.refused}]\` table, then run \`cxstatusline install\` again. Nothing was changed.`]);
      return;
    }
    expect({ status, said: h.said }).toMatchObject({ status: 0 });
    const installed = h.text()!;
    const config = Bun.TOML.parse(installed) as { tui: Obj; mcp_servers: Record<string, Obj> };
    expect(config.tui.status_line_provider).toEqual(OURS);
    expect(config.mcp_servers.cxstatusline).toMatchObject({ command: process.execPath, args: [CLI, "provider"] });
    expect(theirs(installed)).toEqual(theirs(layout.toml ?? ""));
    if (layout.keeps) expect(installed).toContain(layout.keeps);
    if (layout.symlink) expect(lstatSync(h.file).isSymbolicLink()).toBe(true);

    await revert(codex, h.env, readNativeState(h.paths.nativeStateFile)!.previous);
    expect(h.loads()).toBe(true);
    const reverted = Bun.TOML.parse(h.text()!) as { tui?: Obj; mcp_servers?: Record<string, Obj> };
    const before = Bun.TOML.parse(layout.toml ?? "") as { tui?: Obj };
    expect(reverted.tui?.status_line_provider).toEqual(before.tui?.status_line_provider);
    expect(reverted.mcp_servers?.cxstatusline).toBeUndefined();
    const { cxstatusline: _ours, ...otherServers } = (Bun.TOML.parse(layout.toml ?? "") as { mcp_servers?: Obj }).mcp_servers ?? {};
    expect(pruned({ ...reverted, tui: { ...reverted.tui, status_line_provider: undefined } }))
      .toEqual(pruned({ ...before, tui: { ...before.tui, status_line_provider: undefined }, mcp_servers: otherServers }));
  } finally {
    await h.home.remove();
  }
}

/** An install in a process of its own, hung up on right after Codex has written a file it cannot load. */
async function checkHangup(codex: string): Promise<void> {
  const layout = LAYOUTS.find((l) => l.name === "comment before an inline selection")!;
  const h = prepare(codex, layout);
  try {
    const child = Bun.spawn([process.execPath, KILLED, codex], { env: h.env as Record<string, string>, stdout: "pipe", stderr: "inherit" });
    const reader = child.stdout.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain("written");
    child.kill("SIGHUP");
    await child.exited;
    expect(h.text()).toBe(layout.toml);
    expect(h.loads()).toBe(true);
  } finally {
    await h.home.remove();
  }
}

describe.each(["0.178.0", "0.180.0"])("config.toml in Codex %s", (version) => {
  const stock = stockCodex(version);

  test.concurrent.each(LAYOUTS.map((l) => [l.name, l] as const))("install and revert: %s", async (_, layout) => {
    await checkInstallAndRevert(await stock, layout);
  }, 60_000);

  test.concurrent.each(LAYOUTS.map((l) => [l.name, l] as const))("a failed install leaves the bytes: %s", async (_, layout) => {
    await checkFailedInstall(await stock, layout);
  }, 60_000);

  test.concurrent("a hung up install puts the file back", async () => {
    await checkHangup(await stock);
  }, 60_000);
});
