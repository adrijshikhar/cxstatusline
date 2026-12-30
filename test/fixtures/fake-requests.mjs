// Both the CLI fixture and in-process install tests use the same file-backed RPC behaviour.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname } from "node:path";

// Only read-only probes can run in-process. Updates and the app-server have their own protocols.
export function fakeProbe(args, load) {
  if (args.length === 1 && args[0] === "--version") {
    return { status: 0, stdout: `codex-cli ${load().version ?? "0.180.0"}\n`, stderr: "" };
  }
  if (args.length === 3 && args[0] === "app-server" && args[1] === "daemon" && args[2] === "version") {
    const { daemon } = load();
    const answer = daemon === true ? { status: "running", backend: "pid" } : daemon;
    return { status: daemon ? 0 : 1, stdout: daemon ? `${JSON.stringify(answer)}\n` : "", stderr: "" };
  }
}

export function fakeRequests(userFile, save, interrupt) {
  const revision = (text) => createHash("sha256").update(text.toString().replace(/^#.*\n/gm, "")).digest("hex");
  // Once something was written, a missing file means the write was taken back.
  function userConfig(state) {
    if (!existsSync(userFile)) return state.writes ? (state.initial ?? {}) : (state.config ?? {});
    const text = readFileSync(userFile, "utf8").replace(/^#.*$/gm, "");
    return state.toml ? Bun.TOML.parse(text) : text.trim() ? JSON.parse(text) : {};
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
      { name: { type: "user", file: userFile, profile: null }, config: state.config ?? {},
        version: revision(existsSync(userFile) ? readFileSync(userFile) : "") },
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
    if (state.interrupt) interrupt();
    save({ ...state, initial: state.initial ?? state.config ?? {}, config, writes: [...(state.writes ?? []), params] });
    mkdirSync(dirname(userFile), { recursive: true });
    if (state.competingEdit !== undefined) {
      writeFileSync(userFile, state.competingEdit);
      throw new Error("another writer changed the config");
    }
    const comments = state.toml && existsSync(userFile)
      ? (readFileSync(userFile, "utf8").match(/^#.*\n/gm) ?? []).join("") : "";
    const written = state.toml ? comments + Bun.TOML.stringify(config) : JSON.stringify(config);
    writeFileSync(userFile, state.unloadable ? "[broken" : written);
    if (state.afterWrite) writeFileSync(userFile, state.afterWrite + written);
    chmodSync(userFile, 0o600); // as Codex leaves it
    const overridden = Object.keys(state.managed ?? {}).length > 0;
    return { version: state.noRevision ? undefined : revision(written), filePath: userFile, status: overridden ? "okOverridden" : "ok", overriddenMetadata: overridden ? { message: "managed" } : null };
  }

  return {
    __proto__: null,
    initialize: () => ({ userAgent: "fake-codex" }),
    "config/read": readConfig,
    "config/batchWrite": batchWrite,
    "mcpServerStatus/list": listServers,
    "experimentalFeature/list": listFeatures,
  };
}
