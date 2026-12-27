import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { openCodex, type CodexClient } from "../../src/native/codex-client";
import { buildRegistration, confirm, nodePath, readSelection, type Registration, registrationEdits, type Selection, unregistrationEdits } from "../../src/native/registration";
import type { ConfigEdit } from "../../src/native/config-change";
import { tmpEnv } from "../helpers";

const FAKE = resolve(import.meta.dir, "../fixtures/fake-codex.mjs");
const OURS = { server: "cxstatusline", tool: "statusline" };
const THEIRS = { server: "other", tool: "footer" };
const REGISTRATION = buildRegistration({ node: "/abs/node", script: "/abs/cxstatusline.js", env: {} });

let open: CodexClient[] = [];
let roots: string[] = [];
afterEach(async () => {
  await Promise.all(open.map((c) => c.close()));
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  open = [];
  roots = [];
});

/** A client on a fake Codex whose state starts as `state`. */
async function fakeCodex(state: object = {}) {
  const { env, root } = tmpEnv();
  roots.push(root);
  const file = join(root, "fake-codex.json");
  writeFileSync(file, JSON.stringify(state));
  const bin = join(root, "codex");
  writeFileSync(bin, `#!/bin/sh\nexec '${process.execPath}' '${FAKE}' "$@"\n`);
  chmodSync(bin, 0o755);
  const client = await openCodex(bin, { ...env, FAKE_CODEX_STATE: file });
  open.push(client);
  return { client, state: () => JSON.parse(readFileSync(file, "utf8")) };
}

async function write(client: CodexClient, edits: readonly ConfigEdit[]): Promise<void> {
  if (edits.length === 0) return;
  await client.request("config/batchWrite", { edits: edits.map((edit) => ({ ...edit, mergeStrategy: "replace" })) });
}

const register = async (client: CodexClient, registration: Registration) => write(client, await registrationEdits(client, registration));
const unregister = async (client: CodexClient, previous: Selection | null) => write(client, await unregistrationEdits(client, previous));

describe("buildRegistration", () => {
  test("runs the provider with Node and forwards only the variables that are set", () => {
    const env = {
      HOME: "/home/u", PATH: "/usr/bin",
      XDG_CONFIG_HOME: "/x/config", CODEX_HOME: "/x/codex", XDG_STATE_HOME: "/x/state",
      CXSTATUSLINE_WIDTH: "120", CXSTATUSLINE_WEB: undefined,
      // The old launcher sets it, so a footer installed from a patched Codex would keep it.
      CXSTATUSLINE_COMMAND: "'/x/cxstatusline' render",
      GH_TOKEN: "secret-one", GITHUB_TOKEN: "secret-two",
    };
    const registration = buildRegistration({ node: "/abs/node", script: "/abs/cxstatusline.js", env });
    expect(registration).toEqual({
      command: "/abs/node",
      args: ["/abs/cxstatusline.js", "provider"],
      env: { XDG_CONFIG_HOME: "/x/config", CODEX_HOME: "/x/codex", CXSTATUSLINE_WIDTH: "120" },
      env_vars: ["GH_TOKEN", "GITHUB_TOKEN", "GH_CONFIG_DIR", "COLORTERM"],
    });
    expect(JSON.stringify(registration)).not.toContain("secret");
  });
});

describe("nodePath", () => {
  /** An executable at `path` under a throwaway folder, and a `PATH` folder linking to it. */
  function install(path: string): { node: string; linked: string; root: string } {
    const { root } = tmpEnv();
    roots.push(root);
    const node = join(root, path);
    mkdirSync(join(node, ".."), { recursive: true });
    writeFileSync(node, "");
    const linked = join(root, "linked");
    mkdirSync(linked);
    symlinkSync(node, join(linked, "node"));
    return { node: realpathSync(node), linked, root };
  }

  test("keeps Homebrew's PATH link, which outlives an upgrade", () => {
    const { node, linked, root } = install("Cellar/node/26.0.0/bin/node");
    const env = { PATH: [join(root, "none"), "/bin", linked].join(":") };
    expect(nodePath(env, node)).toBe(join(linked, "node"));
  });

  test("keeps the nix profile link over the store path", () => {
    const store = "/nix/store/abc-nodejs-26.0.0/bin/node";
    const real = (path: string) => (path === "/home/u/.nix-profile/bin/node" || path === store ? store : path);
    expect(nodePath({ PATH: "/home/u/.nix-profile/bin" }, store, real)).toBe("/home/u/.nix-profile/bin/node");
  });

  test("writes the real path under fnm, whose PATH folder lasts as long as one shell", () => {
    const { node, linked } = install("fnm/node-versions/v26.0.0/installation/bin/node");
    expect(nodePath({ PATH: linked }, join(linked, "node"))).toBe(node);
  });

  test("writes the real path of a plain install", () => {
    const { node, linked } = install("usr/local/bin/node");
    expect(nodePath({ PATH: linked }, node)).toBe(node);
    expect(nodePath({}, node)).toBe(node);
  });

  test("ignores relative and empty PATH entries", () => {
    const { node, linked } = install("Cellar/node/26.0.0/bin/node");
    expect(nodePath({ PATH: ["", ".", relative(process.cwd(), linked)].join(":") }, node)).toBe(node);
  });
});

describe("readSelection", () => {
  test("gives what Codex has selected", async () => {
    expect(await readSelection((await fakeCodex()).client)).toBeNull();
    expect(await readSelection((await fakeCodex({ config: { tui: { status_line_provider: "default" } } })).client)).toBe("default");
    expect(await readSelection((await fakeCodex({ config: { tui: { status_line_provider: THEIRS } } })).client)).toEqual(THEIRS);
  });

  test("ignores a selection that only another layer makes", async () => {
    expect(await readSelection((await fakeCodex({ managed: { status_line_provider: THEIRS } })).client)).toBeNull();
    const both = { config: { tui: { status_line_provider: "default" } }, managed: { status_line_provider: THEIRS } };
    expect(await readSelection((await fakeCodex(both)).client)).toBe("default");
  });
});

describe("register", () => {
  test("writes the server and the selection in one request", async () => {
    const { client, state } = await fakeCodex({ config: { model: "kept" } });
    await register(client, REGISTRATION);
    expect(state().writes).toEqual([{
      edits: [
        { keyPath: "mcp_servers.cxstatusline", value: REGISTRATION, mergeStrategy: "replace" },
        { keyPath: "tui.status_line_provider", value: OURS, mergeStrategy: "replace" },
      ],
    }]);
    expect(state().config.model).toBe("kept");
  });

  test("does not write again what is already there", async () => {
    const { client, state } = await fakeCodex();
    await register(client, REGISTRATION);
    await register(client, REGISTRATION);
    expect(state().writes).toHaveLength(1);
  });

  test.each([
    ["another program", { ...REGISTRATION, command: "/old/node" }, OURS],
    ["a server the user switched off", { ...REGISTRATION, enabled: false }, OURS],
    ["another selection", REGISTRATION, THEIRS],
  ])("writes over %s", async (_, server, selection) => {
    const { client, state } = await fakeCodex({ config: { mcp_servers: { cxstatusline: server }, tui: { status_line_provider: selection } } });
    await register(client, REGISTRATION);
    expect(state().writes).toHaveLength(1);
    expect(state().config.mcp_servers.cxstatusline).toEqual(REGISTRATION);
    expect(state().config.tui.status_line_provider).toEqual(OURS);
  });
});

describe("register over what the user set", () => {
  const theirs = {
    command: "/old/node",
    args: ["/old/cxstatusline.js", "provider"],
    env: { MINE: "1", CODEX_HOME: "/gone", CXSTATUSLINE_WIDTH: "80" },
    env_vars: ["MINE_TOKEN", { name: "GH_TOKEN", source: "local" }, "MINE_TOKEN"],
    startup_timeout_sec: 30,
    enabled: false,
  };
  const registration = buildRegistration({ node: "/abs/node", script: "/abs/cxstatusline.js", env: { XDG_CONFIG_HOME: "/x" } });

  test("keeps every entry that is not ours, and switches the server back on", async () => {
    const { client, state } = await fakeCodex({ config: { mcp_servers: { cxstatusline: theirs } } });
    await register(client, registration);
    expect(state().config.mcp_servers.cxstatusline).toEqual({
      command: "/abs/node",
      args: ["/abs/cxstatusline.js", "provider"],
      env: { MINE: "1", XDG_CONFIG_HOME: "/x" },
      env_vars: ["MINE_TOKEN", { name: "GH_TOKEN", source: "local" }, "GITHUB_TOKEN", "GH_CONFIG_DIR", "COLORTERM"],
      startup_timeout_sec: 30,
    });
    await register(client, registration);
    expect(state().writes).toHaveLength(1);
  });

  test("leaves enabled = true alone", async () => {
    const config = { mcp_servers: { cxstatusline: { ...REGISTRATION, enabled: true } }, tui: { status_line_provider: OURS } };
    const { client, state } = await fakeCodex({ config });
    await register(client, REGISTRATION);
    expect(state().writes).toBeUndefined();
  });

  test("unregister gives back the user's file under a managed override", async () => {
    const config = { model: "kept", tui: { alternate_screen: "never" } };
    const { client, state } = await fakeCodex({ config, managed: { status_line_provider: THEIRS } });
    const previous = await readSelection(client);
    await register(client, REGISTRATION);
    await unregister(client, previous);
    expect(state().config).toEqual({ ...config, mcp_servers: {} });
  });
});

describe("confirm", () => {
  const registered = { mcp_servers: { cxstatusline: REGISTRATION }, tui: { status_line_provider: OURS } };
  const listed = (entry: object) => [{ name: "cxstatusline", toolsError: null, tools: {}, ...entry }];

  test("gives null when all is well", async () => {
    expect(await confirm((await fakeCodex({ config: registered })).client)).toBeNull();
  });

  test.each([
    ["the feature is switched off", { features: [{ name: "tui_extensions_statusline", enabled: false }] }, "switched off"],
    ["the feature is unknown to Codex", { features: [] }, "switched off"],
    ["another provider is selected", { config: { ...registered, tui: { status_line_provider: THEIRS } } }, "other/footer"],
    ["Codex's own footer is selected", { config: { ...registered, tui: { status_line_provider: "default" } } }, "its own status line"],
    ["nothing is selected", { config: { ...registered, tui: {} } }, "its own status line"],
    ["our server is not listed", { status: [] }, "does not list"],
    ["its tools could not be read", { status: listed({ toolsError: "spawn ENOENT" }) }, "spawn ENOENT"],
    ["the tool is missing", { status: listed({}) }, "footer tool"],
    ["the footer entry is missing", { status: listed({ tools: { statusline: { _meta: {} } } }) }, "footer tool"],
  ])("says why when %s", async (_, state, reason) => {
    const { client } = await fakeCodex({ config: registered, ...state });
    expect(await confirm(client)).toContain(reason);
  });

  test("finds the feature on a later page", async () => {
    const features = [{ name: "a", enabled: true }, { name: "b", enabled: true }, { name: "tui_extensions_statusline", enabled: true }];
    expect(await confirm((await fakeCodex({ config: registered, features, pageSize: 1 })).client)).toBeNull();
  });

  test("stops when Codex repeats a page cursor", async () => {
    const { client } = await fakeCodex({ config: registered, stuckCursor: true });
    expect(await confirm(client)).toContain("switched off");
  });

  test("gives the first reason when several apply", async () => {
    const { client } = await fakeCodex({ features: [{ name: "tui_extensions_statusline", enabled: false }] });
    expect(await confirm(client)).toContain("switched off");
  });

  test("says a managed setting is in the way when it overrides our write", async () => {
    const { client, state } = await fakeCodex({ managed: { status_line_provider: THEIRS } });
    await register(client, REGISTRATION);
    expect(state().config.tui.status_line_provider).toEqual(OURS);
    expect(await confirm(client)).toContain("managed setting");
  });
});

describe("unregister", () => {
  const registered = { mcp_servers: { cxstatusline: REGISTRATION, keep: { command: "true" } }, tui: { status_line_provider: OURS } };

  test.each([["default" as const], [THEIRS]])("restores the previous selection %p", async (previous) => {
    const { client, state } = await fakeCodex({ config: registered });
    await unregister(client, previous);
    expect(state().writes).toHaveLength(1);
    expect(state().config.tui.status_line_provider).toEqual(previous);
    expect(Object.keys(state().config.mcp_servers)).toEqual(["keep"]);
  });

  test("removes the selection when there was none", async () => {
    const { client, state } = await fakeCodex({ config: registered });
    await unregister(client, null);
    expect(state().config.tui).toEqual({});
    expect(Object.keys(state().config.mcp_servers)).toEqual(["keep"]);
  });

  test("leaves a selection that is no longer ours, and still removes our server", async () => {
    const { client, state } = await fakeCodex({ config: { ...registered, tui: { status_line_provider: THEIRS } } });
    await unregister(client, "default");
    expect(state().config.tui.status_line_provider).toEqual(THEIRS);
    expect(Object.keys(state().config.mcp_servers)).toEqual(["keep"]);
  });
});
