import { realpathSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Env } from "../env";
import type { CodexClient } from "./codex-client";
import type { ConfigEdit } from "./config-change";
import { RESOURCE_URI, SERVER_NAME, TOOL_NAME } from "./names";

export type Selection = "default" | { readonly server: string; readonly tool: string };

export interface Registration {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly env_vars: readonly string[];
}

const SERVER_KEY = `mcp_servers.${SERVER_NAME}`;
const SELECTION_KEY = "tui.status_line_provider";
const FEATURE = "tui_extensions_statusline";
export const OURS: Selection = { server: SERVER_NAME, tool: TOOL_NAME };

/** Passed through by name, so Codex reads them at each start and no token is ever written down. */
const FORWARDED = ["GH_TOKEN", "GITHUB_TOKEN", "GH_CONFIG_DIR", "COLORTERM"];
/** Where our files are. Written by value: Codex starts MCP servers with a bare environment. */
const COPIED = ["XDG_CONFIG_HOME", "XDG_CACHE_HOME", "CODEX_HOME"];

function realPath(path: string): string | null {
  try { return realpathSync(path); } catch { return null; }
}

/**
 * The path of `node` to write down. Homebrew and nix delete the versioned folder on upgrade, so
 * there a `PATH` link to it lasts longer. Anywhere else such a link can be the shorter-lived one:
 * fnm puts `node` in a folder made for one shell.
 */
export function nodePath(env: Env, execPath: string, real: (path: string) => string | null = realPath): string {
  const running = real(execPath);
  if (running === null) return execPath;
  if (!running.includes("/Cellar/") && !running.startsWith("/nix/store/")) return running;
  const link = (env.PATH ?? "").split(delimiter)
    .filter(isAbsolute)
    .map((dir) => join(dir, "node"))
    .find((candidate) => real(candidate) === running);
  return link ?? running;
}

/** The entries of the server's `env` that we set, and so also remove. */
const owned = (name: string): boolean => COPIED.includes(name) || name.startsWith("CXSTATUSLINE_");

export function buildRegistration(options: { readonly node: string; readonly script: string; readonly env: Env }): Registration {
  const copied = Object.entries(options.env).filter(
    // The old launcher sets CXSTATUSLINE_COMMAND; still "owned", so an entry written before goes.
    (entry): entry is [string, string] => entry[1] !== undefined && owned(entry[0]) && entry[0] !== "CXSTATUSLINE_COMMAND",
  );
  return { command: options.node, args: [options.script, "provider"], env: Object.fromEntries(copied), env_vars: FORWARDED };
}

export type ServerEntry = Readonly<Record<string, unknown>>;

interface Config {
  readonly mcp_servers?: Readonly<Record<string, ServerEntry>>;
  readonly tui?: { readonly status_line_provider?: Selection | null; readonly alternate_screen?: string | null };
}

/**
 * `effective` is what Codex runs with, every layer applied. `user` is the user's own config.toml as
 * written: the one file we change, so the one that says what is ours and what to put back. `file`
 * is its path, whether or not it exists yet.
 */
export async function readConfig(client: CodexClient): Promise<{ effective: Config; user: Config; file: string }> {
  const { config, layers } = (await client.request("config/read", { includeLayers: true })) as {
    config: Config;
    layers: readonly { readonly name: { readonly type: string; readonly file?: string }; readonly config: Config }[];
  };
  const user = layers.find((layer) => layer.name.type === "user");
  if (!user?.name.file) throw new Error("Codex did not say where its config.toml is");
  return { effective: config, user: user.config, file: user.name.file };
}

/** The selection the user's own file makes, whatever other layers say. */
export async function readSelection(client: CodexClient): Promise<Selection | null> {
  return (await readConfig(client)).user.tui?.status_line_provider ?? null;
}

/** The effective one: a managed setting or a profile can be what keeps Codex out of fullscreen. */
export async function readAlternateScreen(client: CodexClient): Promise<string | null> {
  return (await readConfig(client)).effective.tui?.alternate_screen ?? null;
}

/** An `env_vars` item is a name, or a table that carries one. */
const variableName = (item: unknown): unknown => (typeof item === "string" ? item : (item as { name?: unknown }).name);

/** Our settings laid over the user's entry. Users add their own keys and variables to it. */
function merged(existing: ServerEntry, registration: Registration): ServerEntry {
  const env = Object.entries((existing.env ?? {}) as Record<string, string>).filter(([name]) => !owned(name));
  const variables = [...((existing.env_vars ?? []) as readonly unknown[]), ...registration.env_vars];
  const entry: ServerEntry = {
    ...existing,
    command: registration.command,
    args: registration.args,
    env: { ...Object.fromEntries(env), ...registration.env },
    env_vars: variables.filter((item, i) => variables.findIndex((other) => variableName(other) === variableName(item)) === i),
  };
  // The user just asked for the footer, so a server switched off earlier comes back on.
  if (entry.enabled !== false) return entry;
  const { enabled: _off, ...on } = entry;
  return on;
}

/** What to write to set the footer up; nothing when it already is. */
export async function registrationEdits(client: CodexClient, registration: Registration): Promise<readonly ConfigEdit[]> {
  const { user } = await readConfig(client);
  const existing = user.mcp_servers?.[SERVER_NAME];
  const entry = merged(existing ?? {}, registration);
  if (isDeepStrictEqual(entry, existing) && isDeepStrictEqual(user.tui?.status_line_provider, OURS)) return [];
  return [{ keyPath: SERVER_KEY, value: entry }, { keyPath: SELECTION_KEY, value: OURS }];
}

export async function featureEnabled(client: CodexClient): Promise<boolean> {
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const page = (await client.request("experimentalFeature/list", cursor === null ? {} : { cursor })) as {
      data: readonly { name: string; enabled: boolean }[];
      nextCursor?: string | null;
    };
    const feature = page.data.find((f) => f.name === FEATURE);
    if (feature) return feature.enabled;
    if (cursor !== null) seen.add(cursor);
    cursor = page.nextCursor ?? null;
  } while (cursor !== null && !seen.has(cursor));
  return false;
}

interface ServerStatus {
  readonly name: string;
  readonly toolsError?: string | null;
  readonly tools?: Readonly<Record<string, {
    readonly _meta?: { readonly "openai/ui"?: { readonly entrypoints?: readonly { type: string; resourceUri: string }[] } };
  }>>;
}

async function serverProblem(client: CodexClient): Promise<string | null> {
  const { data } = (await client.request("mcpServerStatus/list", { serverName: SERVER_NAME, detail: "toolsAndAuthOnly" })) as {
    data: readonly ServerStatus[];
  };
  const server = data.find((s) => s.name === SERVER_NAME);
  if (!server) return `Codex does not list the ${SERVER_NAME} MCP server`;
  if (server.toolsError) return `Codex could not read the ${SERVER_NAME} tools: ${server.toolsError}`;
  const entrypoints = server.tools?.[TOOL_NAME]?._meta?.["openai/ui"]?.entrypoints ?? [];
  if (entrypoints.some((e) => e.type === "statusline" && e.resourceUri === RESOURCE_URI)) return null;
  return `Codex does not see the footer tool of the ${SERVER_NAME} server`;
}

/** Null when Codex will draw our footer, otherwise why it will not. */
export async function confirm(client: CodexClient): Promise<string | null> {
  if (!(await featureEnabled(client))) {
    return `Codex has custom status lines switched off (feature ${FEATURE} in config.toml)`;
  }
  const selection = (await readConfig(client)).effective.tui?.status_line_provider ?? null;
  if (!isDeepStrictEqual(selection, OURS)) {
    const other = selection === null || selection === "default" ? "its own status line" : `${selection.server}/${selection.tool}`;
    return `Codex is using ${other} instead of cxstatusline: a managed setting, or a later change to config.toml, is in the way`;
  }
  return serverProblem(client);
}

/** What to write to take the footer out. A selection the user has since changed stays. */
export async function unregistrationEdits(client: CodexClient, previous: Selection | null): Promise<readonly ConfigEdit[]> {
  const ours = isDeepStrictEqual(await readSelection(client), OURS);
  return [{ keyPath: SERVER_KEY, value: null }, ...(ours ? [{ keyPath: SELECTION_KEY, value: previous }] : [])];
}
