import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { EventEmitter } from "node:events";
import { openCodex } from "../../src/native/codex-client";
import { changeConfig, type ConfigChange, withClears } from "../../src/native/config-change";
import { tmpEnv } from "../helpers";

const FAKE = resolve(import.meta.dir, "../fixtures/fake-codex.mjs");
const KEY = "tui.status_line_provider";
const SERVER = "mcp_servers.cxstatusline";
const EDITS = [{ keyPath: KEY, value: { server: "cxstatusline", tool: "statusline" } }];
const BEFORE = '# mine\n{ "model": "kept" }\n';

describe("withClears", () => {
  const set = { keyPath: KEY, value: "new" };
  const clear = { keyPath: KEY, value: null };
  const user = { tui: { status_line_provider: "default" } };

  test.each([
    ['[tui]\nstatus_line_provider = "default"\n'],
    ['tui.status_line_provider = "default"\n'],
    ['tui = { status_line_provider = "default" }\n'],
    ['# [tui.status_line_provider]\n'],
    ['[[tui.status_line_provider]]\n'],
  ])("removes first a key without a header of its own: %j", (toml) => {
    expect(withClears(toml, user, [set])).toEqual([clear, set]);
  });

  test.each([
    ["[tui.status_line_provider]\n"],
    [' [ "tui" . \'status_line_provider\' ] # mine\r\n'],
  ])("edits in place under %j", (toml) => {
    expect(withClears(toml, user, [set])).toEqual([set]);
  });

  test.each(["env", "tools", "http_headers"])("removes first a server whose %s is written inline", (name) => {
    const server = { keyPath: SERVER, value: { command: "node" } };
    const held = { mcp_servers: { cxstatusline: { command: "old", [name]: { a: {} } } } };
    expect(withClears("[mcp_servers.cxstatusline]\n", held, [server])).toHaveLength(2);
    expect(withClears(`[mcp_servers.cxstatusline]\n[mcp_servers.cxstatusline.${name}]\n`, held, [server])).toEqual([server]);
    // A header further down, as for one tool, makes it a table already.
    expect(withClears(`[mcp_servers.cxstatusline]\n[mcp_servers.cxstatusline.${name}.a]\n`, held, [server])).toEqual([server]);
  });

  test("leaves alone a key that is not there, and a removal", () => {
    expect(withClears("", {}, [set])).toEqual([set]);
    expect(withClears("", user, [clear])).toEqual([clear]);
  });
});

describe("changeConfig", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  function setUp(before: string | null = BEFORE, state: object = {}) {
    const { env, root } = tmpEnv();
    roots.push(root);
    const stateFile = join(root, "fake-codex.json");
    writeFileSync(stateFile, JSON.stringify(state));
    const bin = join(root, "codex");
    writeFileSync(bin, `#!/bin/sh\nexec '${process.execPath}' '${FAKE}' "$@"\n`);
    chmodSync(bin, 0o755);
    const home = env.CODEX_HOME!;
    mkdirSync(home, { recursive: true });
    const file = join(home, "config.toml");
    if (before !== null) writeFileSync(file, before, { mode: 0o640 });
    const open = () => openCodex(bin, { ...env, FAKE_CODEX_STATE: stateFile });
    const change = async (check: ConfigChange["check"], more: Partial<ConfigChange> = {}) =>
      changeConfig({ writer: await open(), open, edits: EDITS, check, ...more });
    const written = () => JSON.parse(readFileSync(stateFile, "utf8")).writes;
    return { root, home, file, open, change, written };
  }

  const refuse = async () => "no";
  const UNCHANGED = { ok: false, reason: "no", restored: true, note: "Your Codex settings are as they were." } as const;

  test("keeps a change that passes the check", async () => {
    const t = setUp();
    expect(await t.change(async () => null)).toEqual({ ok: true });
    expect(readFileSync(t.file, "utf8")).toContain("statusline");
  });

  test("puts back the bytes and the mode", async () => {
    const t = setUp();
    expect(await t.change(refuse)).toEqual(UNCHANGED);
    expect(readFileSync(t.file, "utf8")).toBe(BEFORE);
    expect(statSync(t.file).mode & 0o777).toBe(0o640);
  });

  test("puts back the bytes when Codex cannot load what it wrote", async () => {
    const t = setUp(BEFORE, { unloadable: true });
    const result = await t.change(async () => null);
    expect(result).toMatchObject({ ok: false, restored: true });
    expect(result.ok === false && result.reason).toContain("failed to read configuration");
    expect(readFileSync(t.file, "utf8")).toBe(BEFORE);
  });

  test("writes through a link, and leaves it a link", async () => {
    const t = setUp(null);
    const real = join(t.root, "dotfiles.toml");
    writeFileSync(real, BEFORE);
    symlinkSync(real, t.file);
    expect(await t.change(refuse)).toEqual(UNCHANGED);
    expect(lstatSync(t.file).isSymbolicLink()).toBe(true);
    expect(readFileSync(real, "utf8")).toBe(BEFORE);
  });

  test("leaves a later change of someone else's that Codex can load", async () => {
    const t = setUp();
    const theirs = '{ "model": "theirs" }';
    const result = await t.change(async () => {
      writeFileSync(t.file, theirs);
      return "no";
    });
    expect(result).toMatchObject({ restored: false, note: expect.stringContaining("Something else changed") });
    expect(readFileSync(t.file, "utf8")).toBe(theirs);
  });

  test("overwrites a later change that leaves Codex unable to load", async () => {
    const t = setUp();
    const result = await t.change(async () => {
      writeFileSync(t.file, "[broken");
      return "no";
    });
    expect(result).toEqual(UNCHANGED);
    expect(readFileSync(t.file, "utf8")).toBe(BEFORE);
  });

  test("says so when the file cannot be put back", async () => {
    const t = setUp();
    const result = await t.change(async () => {
      chmodSync(t.home, 0o500); // no rename beside the file
      return "no";
    });
    chmodSync(t.home, 0o700);
    expect(result).toMatchObject({ restored: false, note: expect.stringContaining(`Could not put ${realpathSync(t.file)} back`) });
  });

  test("does not write at all when the original cannot be read", async () => {
    const t = setUp();
    chmodSync(t.file, 0o000);
    const result = await t.change(async () => null);
    chmodSync(t.file, 0o640);
    expect(result).toMatchObject({ ok: false, restored: true });
    expect(readFileSync(t.file, "utf8")).toBe(BEFORE);
  });

  test("checks without writing when there is nothing to change", async () => {
    const t = setUp();
    expect(await t.change(refuse, { edits: [] })).toEqual(UNCHANGED);
    expect(t.written()).toBeUndefined();
    expect(readFileSync(t.file, "utf8")).toBe(BEFORE);
  });

  test("handles a closed terminal like the other signals", async () => {
    const t = setUp();
    const signals = new EventEmitter();
    const result = await t.change(async () => {
      signals.emit("SIGHUP");
      return new Promise<string | null>(() => {});
    }, { signals });
    expect(result).toMatchObject({ ok: false, restored: true, signal: "SIGHUP" });
    expect(readFileSync(t.file, "utf8")).toBe(BEFORE);
  });

  test.each(["config/batchWrite: refused", "codex app-server did not answer config/batchWrite in 10 ms"])(
    "leaves a change made while the write failed with %s", async (failure) => {
      const t = setUp();
      const theirs = '{ "model": "theirs" }';
      const writer = await t.open();
      const failing = {
        close: writer.close,
        request: async (method: string, params: object) => {
          if (method !== "config/batchWrite") return writer.request(method, params);
          writeFileSync(t.file, theirs);
          throw new Error(failure);
        },
      };
      const result = await t.change(async () => null, { writer: failing });
      expect(result).toMatchObject({ ok: false, reason: failure, restored: false });
      expect(readFileSync(t.file, "utf8")).toBe(theirs);
      expect(result.ok ? "" : result.note).toContain("did not confirm");
    });

  test.each([
    ["tui", `tui = { animations = false }\n`, KEY],
    ["mcp_servers", `# mine\n"mcp_servers"={ other = {} }\n`, SERVER],
  ])("writes nothing when %s is one inline table", async (table, toml, keyPath) => {
    for (const value of ["x", null]) {
      const t = setUp(toml);
      // The fake reads JSON, so what Codex would say about a real file is given here.
      const writer = await t.open();
      const answering = {
        close: writer.close,
        request: async (method: string, params: object) => method === "config/read"
          ? { config: {}, layers: [{ name: { type: "user", file: t.file }, config: {} }] }
          : writer.request(method, params),
      };
      const result = await t.change(async () => null, { writer: answering, edits: [{ keyPath, value }] });
      expect(result).toMatchObject({ ok: false, restored: true, inlineTable: table, reason: `\`${table}\` is written as one inline table in ${realpathSync(t.file)}` });
      expect(t.written()).toBeUndefined();
      expect(readFileSync(t.file, "utf8")).toBe(toml);
    }
  });

  test("takes an inline table under another header for none of ours", async () => {
    const t = setUp('# { }\n');
    writeFileSync(t.file, '# [other]\n# tui = { }\n{}');
    expect(await t.change(async () => null)).toEqual({ ok: true });
  });
});
