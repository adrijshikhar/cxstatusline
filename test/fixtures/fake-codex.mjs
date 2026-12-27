#!/usr/bin/env node
// Stands in for Codex in tests: `--version` and the app-server requests we make, answered from the
// JSON file named by FAKE_CODEX_STATE. Every write is applied there and recorded in `writes`.
//
// State: { version, config, managed?, features?, pageSize?, stuckCursor?, status?, writes? }
//   config:  the user's own config.toml
//   managed: `[tui]` keys that win over the user's, as a managed setting does
//   stuckCursor: the feature list never gets past its first page
//   status:  replaces what mcpServerStatus/list would answer
//   daemon:  `app-server daemon version` finds a background server; true for a managed one, else what it prints
//   unloadable: a write leaves a config.toml that no config/read can parse
//   interrupt: a write sends SIGINT to whoever asked for it, as Ctrl-C would
//   update:  what `codex update` does: `fail` exits 1, `version` is installed, `link: [from, to]`
//            replaces `from` with a link to `to`, as Codex's standalone updater does with its own
//
// A write also puts the user's configuration in $CODEX_HOME/config.toml, as JSON. While that file
// is there it is what counts (lines starting with # are comments), so a test can change the bytes.
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";

const file = process.env.FAKE_CODEX_STATE;
const userFile = join(process.env.CODEX_HOME ?? join(process.env.HOME, ".codex"), "config.toml");
const save = (state) => writeFileSync(file, JSON.stringify(state));
const load = () => JSON.parse(readFileSync(file, "utf8"));

// Once something was written, a missing file means the write was taken back.
function userConfig(state) {
  if (!existsSync(userFile)) return state.writes ? (state.initial ?? {}) : (state.config ?? {});
  const text = readFileSync(userFile, "utf8").replace(/^#.*$/gm, "");
  return text.trim() ? JSON.parse(text) : {};
}

// Codex fills these in for every MCP server it reads back.
const ADDED = { environment_id: "local", enabled: true, tool_timeout_sec: null };

function effectiveConfig({ config = {}, managed = {} }) {
  const servers = Object.entries(config.mcp_servers ?? {}).map(([name, entry]) => [name, { ...ADDED, ...entry }]);
  return {
    mcp_servers: Object.fromEntries(servers),
    tui: { alternate_screen: "auto", status_line_provider: null, ...config.tui, ...managed },
  };
}

// Highest first, each as its file reads: nothing filled in. Version 0.178.0 and 0.180.0 answer so.
function readConfig(stored, { includeLayers }) {
  const state = { ...stored, config: userConfig(stored) };
  const config = effectiveConfig(state);
  if (!includeLayers) return { config };
  const layers = [
    ...(state.managed ? [{ name: { type: "legacyManagedConfigTomlFromMdm" }, config: { tui: state.managed } }] : []),
    { name: { type: "user", file: userFile, profile: null }, config: state.config ?? {} },
    { name: { type: "system", file: "/etc/codex/config.toml" }, config: {} },
  ];
  return { config, layers };
}

const footerTool = {
  name: "statusline",
  _meta: { "openai/ui": { entrypoints: [{ type: "statusline", resourceUri: "ui://cxstatusline/footer" }] } },
};

function listServers(state, { serverName }) {
  const configured = Object.keys(userConfig(state).mcp_servers ?? {}).map((name) => ({ name, toolsError: null, tools: { statusline: footerTool } }));
  return { data: (state.status ?? configured).filter((s) => !serverName || s.name === serverName), nextCursor: null };
}

function listFeatures(state, { cursor }) {
  const all = state.features ?? [{ name: "tui_extensions_statusline", enabled: true }];
  if (state.stuckCursor) return { data: [], nextCursor: "again" };
  const from = Number(cursor ?? 0);
  const to = from + (state.pageSize ?? all.length);
  return { data: all.slice(from, to), nextCursor: to < all.length ? String(to) : null };
}

const changed = (object, [key, ...rest], value) => {
  if (rest.length > 0) return { ...object, [key]: changed(object[key] ?? {}, rest, value) };
  const { [key]: _old, ...others } = object;
  return value === null ? others : { ...others, [key]: value };
};

function batchWrite(state, params) {
  const before = userConfig(state);
  const config = params.edits.reduce((c, e) => changed(c, e.keyPath.split("."), e.value), before);
  if (state.interrupt) process.kill(process.ppid, "SIGINT");
  save({ ...state, initial: state.initial ?? state.config ?? {}, config, writes: [...(state.writes ?? []), params] });
  mkdirSync(dirname(userFile), { recursive: true });
  writeFileSync(userFile, state.unloadable ? "[broken" : JSON.stringify(config));
  chmodSync(userFile, 0o600); // as Codex leaves it
  const overridden = Object.keys(state.managed ?? {}).length > 0;
  return { status: overridden ? "okOverridden" : "ok", overriddenMetadata: overridden ? { message: "managed" } : null };
}

const handlers = {
  initialize: () => ({ userAgent: "fake-codex" }),
  "config/read": readConfig,
  "config/batchWrite": batchWrite,
  "mcpServerStatus/list": listServers,
  "experimentalFeature/list": listFeatures,
};

if (process.argv[2] === "--version") {
  console.log(`codex-cli ${load().version ?? "0.180.0"}`);
} else if (process.argv[2] === "update") {
  const state = load();
  const { fail, version, link } = state.update ?? {};
  if (fail) process.exit(1);
  if (link) {
    rmSync(link[0], { force: true });
    symlinkSync(link[1], link[0]);
  }
  save({ ...state, version: version ?? state.version });
} else if (process.argv[3] === "daemon") {
  const { daemon } = load();
  if (daemon) console.log(JSON.stringify(daemon === true ? { status: "running", backend: "pid" } : daemon));
  process.exitCode = daemon ? 0 : 1;
} else {
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) continue;
    const handler = handlers[method];
    let answer = { id, error: { code: -32601, message: `no method ${method}` } };
    try {
      if (handler) answer = { id, result: handler(load(), params) };
    } catch (error) {
      answer = { id, error: { code: -32603, message: `failed to read configuration: ${error.message}` } };
    }
    process.stdout.write(`${JSON.stringify(answer)}\n`);
  }
}
