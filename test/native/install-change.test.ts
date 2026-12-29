import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import type { InstallDeps } from "../../src/commands/install";
import { openCodex } from "../../src/native/codex-client";
import { readNativeState } from "../../src/native/native-state";
import { confirmOnTerminal } from "../../src/utils/interactive";
import { done, executable, expectStops, expectUntouched, install, machine as processMachine, OURS, THEIRS, plain } from "./install-helpers";
import { fakeRequests } from "../fixtures/fake-requests.mjs";

// Keep the real executable for version, daemon and provider checks. Policy tests can
// exercise the same configuration handlers without starting a server for every read.
function machine(options?: Parameters<typeof processMachine>[0]) {
  const m = processMachine(options);
  const handlers = fakeRequests(m.configFile, m.change, () => { throw new Error("interrupt requires a subprocess"); });
  m.deps.openCodex = async (bin, env) => {
    expect(bin).toBe(m.codex);
    expect(env.CODEX_HOME).toBe(m.env.CODEX_HOME);
    return {
      request: async (method, params) => {
        const handler = handlers[method];
        if (!handler) throw new Error(`no method ${method}`);
        return handler(m.state(), params);
      },
      close: async () => {},
    };
  };
  return m;
}

/** A client whose requests go through `intercept` first. */
const through = (intercept: (method: string) => Promise<void> | void): InstallDeps["openCodex"] =>
  async (bin, env, timeout) => {
    const client = await openCodex(bin, env, timeout);
    return {
      close: client.close,
      request: async (method, params) => {
        await intercept(method);
        return client.request(method, params);
      },
    };
  };

/** For a config.toml that is real TOML, which the fake cannot read: answers `config/read` itself. */
const asToml = (open: InstallDeps["openCodex"]): InstallDeps["openCodex"] => async (bin, env, timeout) => {
  const client = await open(bin, env, timeout);
  const file = join(env.CODEX_HOME!, "config.toml");
  return {
    close: client.close,
    request: async (method, params) => method === "config/read"
      ? { config: {}, layers: [{ name: { type: "user", file }, config: { tui: { animations: false } } }] }
      : client.request(method, params),
  };
};

describe("install: another provider", () => {
  const theirs = { config: { tui: { status_line_provider: THEIRS } } };
  const QUESTION = "Codex is using the status line provider other/footer. Replace it with cxstatusline?";

  test("asks, and changes nothing on no", async () => {
    const m = machine({ state: theirs, answer: false });
    expect(await install(m)).toBe(0);
    expect(m.asked).toEqual([QUESTION]);
    expect(plain(m.said)).toEqual(["Installation cancelled. Nothing was changed."]);
    expectUntouched(m);
  });

  test("replaces it on yes, and remembers it", async () => {
    const m = machine({ state: theirs, answer: true });
    expect(await install(m)).toBe(0);
    expect(m.config().tui.status_line_provider).toEqual(OURS);
    expect(readNativeState(m.paths.nativeStateFile)).toEqual({ version: 1, previous: THEIRS });
  });

  test("stops without a terminal and without -y", async () => {
    const m = machine({ state: theirs });
    await expectStops(m, "Codex is using the status line provider other/footer. Run `cxstatusline install -y` to replace it.", { isTTY: false });
    expect(m.asked).toEqual([]);
  });

  test("replaces it with -y, without asking", async () => {
    const m = machine({ state: theirs });
    expect(await install(m, { isTTY: false }, true)).toBe(0);
    expect(m.asked).toEqual([]);
    expect(m.config().tui.status_line_provider).toEqual(OURS);
  });

  test("does not ask about Codex's own status line", async () => {
    const m = machine({ state: { config: { tui: { status_line_provider: "default" } } } });
    expect(await install(m, { isTTY: false })).toBe(0);
    expect(m.asked).toEqual([]);
    expect(readNativeState(m.paths.nativeStateFile)).toEqual({ version: 1, previous: "default" });
  });
});

describe("install: success", () => {
  test("writes both keys and says what to do next", async () => {
    const m = processMachine();
    expect(await install(m)).toBe(0);
    const { config } = m.state();
    expect(config.tui.status_line_provider).toEqual(OURS);
    expect(config.mcp_servers.cxstatusline).toMatchObject({ command: process.execPath, args: [m.script, "provider"] });
    expect(readNativeState(m.paths.nativeStateFile)).toEqual({ version: 1, previous: null });
    expect(plain(m.said)).toEqual([done(m)]);
    expect(existsSync(m.paths.settingsFile)).toBe(false);
  });

  test("writes native.json before the configuration", async () => {
    const m = processMachine();
    let atWrite: unknown;
    const spying = through((method) => {
      if (method === "config/batchWrite") atWrite = readNativeState(m.paths.nativeStateFile);
    });
    expect(await install(m, { openCodex: spying })).toBe(0);
    expect(atWrite).toEqual({ version: 1, previous: null });
  });

  test("writes nothing the second time", async () => {
    const m = machine({ state: { config: { tui: { status_line_provider: THEIRS } } } });
    await install(m, {}, true);
    const before = readFileSync(m.paths.nativeStateFile, "utf8");
    expect(await install(m, { isTTY: false })).toBe(0);
    expect(m.state().writes).toHaveLength(1);
    expect(readFileSync(m.paths.nativeStateFile, "utf8")).toBe(before);
  });

  test("updates only our server for a new Node path, and keeps previous", async () => {
    const m = machine({ state: { config: { model: "kept" } } });
    await install(m);
    const node = join(m.root, "node");
    executable(node, `#!/bin/sh\nexec '${process.execPath}' "$@"\n`);
    expect(await install(m, { node })).toBe(0);
    const { config } = m.state();
    expect(config.mcp_servers.cxstatusline.command).toBe(node);
    expect(config.tui.status_line_provider).toEqual(OURS);
    expect(config.model).toBe("kept");
    expect(readNativeState(m.paths.nativeStateFile)).toEqual({ version: 1, previous: null });
  });

  test.each([
    ["another footer", { status_line_provider: THEIRS }, THEIRS],
    ["Codex's own", { status_line_provider: "default" }, "default"],
    ["nothing", {}, null],
  ] as const)("replaces previous when the user has since selected %s", async (_, tui, previous) => {
    const m = machine({ state: { config: { tui: { status_line_provider: { server: "first", tool: "footer" } } } } });
    await install(m, {}, true);
    m.userWrites({ tui });
    expect(await install(m, {}, true)).toBe(0);
    expect(readNativeState(m.paths.nativeStateFile)).toEqual({ version: 1, previous });
  });

  test("remembers the selection as it is after the question", async () => {
    const m = machine({ state: { config: { tui: { status_line_provider: THEIRS } } } });
    const later = { server: "later", tool: "footer" };
    const ask = async () => {
      m.userWrites({ tui: { status_line_provider: later } });
      return true;
    };
    expect(await install(m, { ask })).toBe(0);
    expect(readNativeState(m.paths.nativeStateFile)).toEqual({ version: 1, previous: later });
  });

  test("does not report a note it cannot work out as a failed install", async () => {
    const m = machine();
    const run: InstallDeps["run"] = (cmd, args, opts) => {
      if (args.includes("daemon")) throw new Error("no daemon");
      return m.deps.run(cmd, args, opts);
    };
    expect(await install(m, { run })).toBe(0);
    expect(plain(m.said)).toEqual([done(m)]);
  });

  test.each(["{", '{"version":1}', '{"version":2,"previous":null}', '{"version":1,"previous":{"server":1}}'])(
    "takes %s for a damaged native.json", (damaged) => {
      const file = machine().configFile;
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, damaged);
      expect(readNativeState(file)).toBeNull();
    });

  test("records null, not our own selection, over a damaged native.json", async () => {
    const m = machine();
    await install(m);
    writeFileSync(m.paths.nativeStateFile, "{");
    await install(m);
    expect(readNativeState(m.paths.nativeStateFile)).toEqual({ version: 1, previous: null });
  });

  test.each([
    ["never", [1, 1], true],
    ["never", [1, 0], false],
    ["auto", [1, 1], false],
  ] as const)("alternate_screen %s with rows %p warns: %p", async (screen, rows, warns) => {
    const m = machine({ state: { config: { tui: { alternate_screen: screen } } } });
    const lines = rows.map((n) => (n ? [{ id: "1", type: "model" }] : []));
    mkdirSync(m.paths.configDir, { recursive: true });
    writeFileSync(m.paths.settingsFile, JSON.stringify({ version: 3, lines }));
    expect(await install(m)).toBe(0);
    const warning = "Warning: Codex is set not to use fullscreen (tui.alternate_screen = \"never\"), so it shows only one of your 2 footer rows.";
    expect(plain(m.said)).toEqual(warns ? [warning, done(m)] : [done(m)]);
  });

  test("says an older background server leaves the footer mostly empty", async () => {
    const m = machine({ state: { daemon: { status: "running", backend: "pid", appServerVersion: "0.165.0" } } });
    expect(await install(m)).toBe(0);
    expect(plain(m.said)).toEqual([
      "Codex's background server is version 0.165.0, older than 0.178.0, so the footer stays mostly empty until the server is stopped once: "
        + `\`${m.codex} app-server daemon stop\`. This can interrupt running work.`,
      done(m),
    ]);
  });

  test("names the command that stops a managed background server, and never runs it", async () => {
    const m = machine({ state: { daemon: true } });
    expect(await install(m)).toBe(0);
    expect(plain(m.said)).toEqual([
      "If a conversation opened before the installation shows no footer, stop Codex's background server once with "
        + `\`${m.codex} app-server daemon stop\`. This can interrupt running work.`,
      done(m),
    ]);
    expect(m.ran).toContain(`${m.codex} app-server daemon version`);
    expect(m.ran.some((c) => c.includes("daemon stop"))).toBe(false);
  });

  test("says nothing of a background server that no daemon manages", async () => {
    const m = machine({ state: { daemon: { status: "running" } } });
    expect(await install(m)).toBe(0);
    expect(plain(m.said)).toEqual([done(m)]);
  });
});

describe("install: when Codex will not show the footer", () => {
  const REASON = "Codex will not show the footer: Codex does not list the cxstatusline MCP server. Your Codex settings are as they were.";
  const theirs = { model: "kept", tui: { status_line_provider: THEIRS } };

  test("leaves the user's bytes and mode, and no native.json", async () => {
    const m = machine({ state: { status: [] } });
    const bytes = m.userWrites(theirs);
    chmodSync(m.configFile, 0o640);
    expect(await install(m, {}, true)).toBe(1);
    expect(plain(m.said)).toEqual([REASON]);
    expect(readFileSync(m.configFile, "utf8")).toBe(bytes);
    expect(statSync(m.configFile).mode & 0o777).toBe(0o640);
    expect(existsSync(m.paths.nativeStateFile)).toBe(false);
  });

  test("names an inline table it cannot write, and changes nothing", async () => {
    const m = machine();
    mkdirSync(m.paths.codexHome, { recursive: true });
    writeFileSync(m.configFile, "tui = { animations = false }\n");
    // The fake reads JSON, so what Codex would say is given here.
    expect(await install(m, { openCodex: asToml(m.deps.openCodex) })).toBe(1);
    expect(plain(m.said)).toEqual([`\`tui\` is written as one inline table in ${realpathSync(m.configFile)}. Write it as a \`[tui]\` table, then run \`cxstatusline install\` again. Nothing was changed.`]);
    expect(readFileSync(m.configFile, "utf8")).toBe("tui = { animations = false }\n");
    expect(existsSync(m.paths.nativeStateFile)).toBe(false);
  });

  test("leaves no config.toml where there was none", async () => {
    const m = machine({ state: { status: [] } });
    expect(await install(m)).toBe(1);
    expect(plain(m.said)).toEqual([REASON]);
    expect(existsSync(m.configFile)).toBe(false);
  });

  test("puts back the earlier entry of a reinstall, and native.json as it was", async () => {
    const m = machine();
    await install(m);
    const earlier = readFileSync(m.configFile, "utf8");
    const stored = '{"version":1,"previous":"default"}';
    writeFileSync(m.paths.nativeStateFile, stored);
    m.change({ status: [] });
    const node = join(m.root, "node");
    executable(node, `#!/bin/sh\nexec '${process.execPath}' "$@"\n`);
    m.said.length = 0;
    expect(await install(m, { node })).toBe(1);
    expect(plain(m.said)).toEqual([REASON]);
    expect(readFileSync(m.configFile, "utf8")).toBe(earlier);
    expect(readFileSync(m.paths.nativeStateFile, "utf8")).toBe(stored);
  });

  test("restores a native.json that this run had changed", async () => {
    const m = machine();
    await install(m);
    const stored = readFileSync(m.paths.nativeStateFile, "utf8");
    m.userWrites(theirs);
    m.change({ status: [] });
    expect(await install(m, {}, true)).toBe(1);
    expect(readFileSync(m.paths.nativeStateFile, "utf8")).toBe(stored);
  });

  test("undoes a write that Codex answered too late, or not at all", async () => {
    const m = processMachine();
    const failing = through((method) => {
      if (method === "experimentalFeature/list") throw new Error("no answer");
    });
    expect(await install(m, { openCodex: failing })).toBe(1);
    expect(plain(m.said)).toEqual(["Codex will not show the footer: no answer. Your Codex settings are as they were."]);
    expect(existsSync(m.configFile)).toBe(false);
    expect(existsSync(m.paths.nativeStateFile)).toBe(false);
  });

  test.each([["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]] as const)("takes the change back on %s", async (signal, status) => {
    const m = processMachine();
    const bytes = m.userWrites(theirs);
    const signals = new EventEmitter();
    const interrupted = through((method) => {
      if (method !== "experimentalFeature/list") return;
      signals.emit(signal);
      return new Promise<void>(() => {});
    });
    expect(await install(m, { openCodex: interrupted, signals }, true)).toBe(status);
    expect(plain(m.said)).toEqual([`Codex will not show the footer: interrupted by ${signal}. Your Codex settings are as they were.`]);
    expect(readFileSync(m.configFile, "utf8")).toBe(bytes);
    expect(existsSync(m.paths.nativeStateFile)).toBe(false);
    expect(signals.listenerCount(signal)).toBe(0);
  });
});

describe("confirmOnTerminal", () => {
  const ask = (type: (input: PassThrough) => void) => {
    const input = new PassThrough();
    const answer = confirmOnTerminal("Replace it?", { input, output: new PassThrough(), terminal: true });
    type(input);
    return answer;
  };

  test.each([["y\n", true], ["YES\n", true], ["n\n", false], ["\n", false], ["yep\n", false]])("reads %j as %p", async (typed, expected) => {
    expect(await ask((input) => input.write(typed))).toBe(expected);
  });

  test("takes Ctrl-C and end of input for no", async () => {
    expect(await ask((input) => input.write("\x03"))).toBe(false);
    expect(await ask((input) => input.write("\x04"))).toBe(false);
    expect(await ask((input) => input.end())).toBe(false);
  });
});
