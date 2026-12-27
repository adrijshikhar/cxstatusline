/**
 * The one way cxstatusline changes Codex's config.toml. Codex does the writing, but for some
 * layouts its writer leaves a file Codex then cannot load. So the original is read first, a freshly
 * started Codex checks the result, and anything short of success puts the file back without asking
 * Codex.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { realFile } from "../paths";
import type { CodexClient } from "./codex-client";
import { readConfig } from "./registration";

/** A null value removes the key. */
export interface ConfigEdit {
  readonly keyPath: string;
  readonly value: unknown;
}

export interface ConfigChange {
  /** Makes the change. Closed before anything is put back, so that it cannot write afterwards. */
  readonly writer: CodexClient;
  /** A new Codex: the writer may answer from memory rather than from the file. */
  readonly open: () => Promise<CodexClient>;
  readonly edits: readonly ConfigEdit[];
  /** Null to keep the change, otherwise why not. */
  readonly check: (fresh: CodexClient) => Promise<string | null>;
  readonly signals?: Pick<NodeJS.EventEmitter, "on" | "off">;
}

/**
 * `restored` says the file is as before; `note` tells the user so, or what to do, and
 * `inlineTable` the table Codex cannot write into.
 */
export type ChangeResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string; readonly restored: boolean; readonly note: string; readonly signal?: NodeJS.Signals; readonly inlineTable?: string };

type Outcome = { readonly restored: boolean; readonly note: string };

interface InlineTable {
  readonly table: string;
  /** The keys under it that were to change, to be removed by hand. */
  readonly keys: readonly string[];
}

interface Progress {
  stopped?: boolean;
  original?: Original;
  /** Codex refused the write, or never answered it. */
  refused?: boolean;
  inline?: InlineTable;
  /** The file right after our write. */
  written?: Buffer | null;
  fresh?: CodexClient;
}

const UNCHANGED: Outcome = { restored: true, note: "Your Codex settings are as they were." };
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const KEY = `(?:[A-Za-z0-9_-]+|"[^"]*"|'[^']*')`;
const HEADER = new RegExp(`^[ \\t]*\\[[ \\t]*(${KEY}(?:[ \\t]*\\.[ \\t]*${KEY})*)[ \\t]*\\][ \\t]*(?:#.*)?\\r?$`, "gm");

/** The `[table]` headers of a file, each as its keys joined by dots. */
function tableHeaders(toml: string): ReadonlySet<string> {
  return new Set([...toml.matchAll(HEADER)].map((header) =>
    (header[1]!.match(new RegExp(KEY, "g")) ?? []).map((key) => key.replace(/^["']|["']$/g, "")).join(".")));
}

/**
 * Codex's writer breaks the file when it turns a value without a header of its own into a table
 * and a comment or blank line stands above it. Removing the key first avoids that, but loses the
 * comment, so a file with the headers Codex itself writes is left to be edited in place.
 */
function needsClearing(toml: string, user: unknown, { keyPath, value }: ConfigEdit): boolean {
  const existing = keyPath.split(".").reduce<unknown>((table, key) => (table as Record<string, unknown> | undefined)?.[key], user);
  if (value === null || existing === undefined || existing === null) return false;
  const headers = [...tableHeaders(toml)];
  if (!headers.includes(keyPath)) return true;
  // A table inside it (`env`, `tools`), written inline by hand, has the same fault.
  return Object.entries(existing as object).some(([name, value]) =>
    typeof value === "object" && value !== null && !Array.isArray(value) &&
    !headers.some((header) => header === `${keyPath}.${name}` || header.startsWith(`${keyPath}.${name}.`)));
}

/** The edits, with a removal ahead of each one that Codex could not make in place. */
export function withClears(toml: string, user: unknown, edits: readonly ConfigEdit[]): ConfigEdit[] {
  return edits.flatMap((edit) => (needsClearing(toml, user, edit) ? [{ keyPath: edit.keyPath, value: null }, edit] : [edit]));
}

const same = (a: Buffer | null, b: Buffer | null): boolean => (a === null || b === null ? a === b : a.equals(b));

interface Original {
  readonly path: string;
  /** Null when there was no file. */
  readonly bytes: Buffer | null;
  readonly mode: number;
}

function readBytes(path: string): Buffer | null {
  try {
    return readFileSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function readOriginal(file: string): Original {
  const path = realFile(file);
  const bytes = readBytes(path);
  return { path, bytes, mode: bytes === null ? 0o600 : statSync(path).mode & 0o777 };
}

/** A rename beside the file: it is never half there. */
function putBack({ path, bytes, mode }: Original): void {
  if (bytes === null) return rmSync(path, { force: true });
  const temporary = join(dirname(path), `.${basename(path)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
  try {
    writeFileSync(temporary, bytes, { mode });
    chmodSync(temporary, mode); // the umask may have narrowed it
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

/** Codex's app-server starts even on a file it cannot read, and only says so when asked. */
async function loads(open: ConfigChange["open"]): Promise<boolean> {
  try {
    const client = await open();
    try {
      await readConfig(client);
      return true;
    } finally {
      await client.close();
    }
  } catch {
    return false;
  }
}

async function settle(change: ConfigChange, original: Original, progress: Progress): Promise<Outcome> {
  const current = readBytes(original.path);
  if (same(current, original.bytes)) return UNCHANGED;
  // Someone else's change is kept, unless it leaves Codex unable to start. After a write that
  // Codex refused or never answered, any other content counts as theirs.
  const theirs = progress.refused || (progress.written !== undefined && !same(current, progress.written));
  if (theirs && (await loads(change.open))) {
    const check = "Check `mcp_servers.cxstatusline` and `tui.status_line_provider` in it.";
    // The change may be Codex's own, written without an answer.
    const what = progress.refused ? `Codex did not confirm the change, and ${original.path} is not as it was` : `Something else changed ${original.path} after cxstatusline did`;
    return { restored: false, note: `${what}, so it was left as it is. ${check}` };
  }
  putBack(original);
  return UNCHANGED;
}

async function undo(change: ConfigChange, original: Original, progress: Progress): Promise<Outcome> {
  try {
    return await settle(change, original, progress);
  } catch (error) {
    return { restored: false, note: `Could not put ${original.path} back (${reasonOf(error)}).` };
  }
}

/** The first table above one of `keyPaths` that the file writes as `name = { … }`. */
function findInlineTable(toml: string, keyPaths: readonly string[]): InlineTable | undefined {
  // Only what stands above the first header belongs to the top level.
  const top = toml.split(/^[ \t]*\[/m, 1)[0]!;
  for (const table of new Set(keyPaths.map((path) => path.split(".")[0]!))) {
    if (new RegExp(`^[ \\t]*(["']?)${table}\\1[ \\t]*=[ \\t]*\\{`, "m").test(top)) {
      return { table, keys: keyPaths.filter((path) => path.startsWith(`${table}.`)) };
    }
  }
  return undefined;
}

/**
 * Codex cannot write into a table written inline: says which one stands in the way of `keyPaths`,
 * for the caller to tell the user before anything is changed.
 */
export function inlineTableIn(file: string, keyPaths: readonly string[]): (InlineTable & { reason: string }) | undefined {
  const { path, bytes } = readOriginal(file);
  const found = findInlineTable(bytes?.toString("utf8") ?? "", keyPaths);
  return found && { ...found, reason: `\`${found.table}\` is written as one inline table in ${path}` };
}

async function write(change: ConfigChange, progress: Progress): Promise<void> {
  const { user, file } = await readConfig(change.writer);
  const inline = inlineTableIn(file, change.edits.map((edit) => edit.keyPath));
  if (inline) {
    progress.inline = inline;
    throw new Error(inline.reason);
  }
  const original = readOriginal(file);
  if (progress.stopped) return;
  progress.original = original;
  const edits = withClears(original.bytes?.toString("utf8") ?? "", user, change.edits);
  try {
    await change.writer.request("config/batchWrite", { edits: edits.map((edit) => ({ ...edit, mergeStrategy: "replace" })) });
  } catch (error) {
    // Not when a signal closed the client under us: then the file is likely our own write.
    progress.refused = !progress.stopped;
    throw error;
  }
  progress.written = readBytes(original.path);
}

async function writeAndCheck(change: ConfigChange, progress: Progress): Promise<string | null> {
  if (change.edits.length > 0) await write(change, progress);
  const fresh = await change.open();
  progress.fresh = fresh;
  try {
    if (progress.stopped) return "stopped";
    await readConfig(fresh);
    return await change.check(fresh);
  } finally {
    await fresh.close();
  }
}

async function takeBack(change: ConfigChange, progress: Progress): Promise<Outcome> {
  progress.stopped = true;
  await Promise.all([change.writer.close(), progress.fresh?.close()]);
  if (progress.inline) {
    const keys = progress.inline.keys.map((key) => `\`${key}\``).join(" and ");
    return { restored: true, note: `Nothing was changed. cxstatusline's keys in it: ${keys}.` };
  }
  return progress.original ? undo(change, progress.original, progress) : UNCHANGED;
}

/** Makes the change, or leaves the file as it was. Never rejects. */
export async function changeConfig(change: ConfigChange): Promise<ChangeResult> {
  const signals: NonNullable<ConfigChange["signals"]> = change.signals ?? process;
  let signal: NodeJS.Signals | undefined;
  let interrupt: (error: Error) => void = () => {};
  const interrupted = new Promise<never>((_, reject) => { interrupt = reject; });
  const listeners = SIGNALS.map((name) => [name, () => {
    signal ??= name;
    interrupt(new Error(`interrupted by ${name}`));
  }] as const);
  for (const [name, listener] of listeners) signals.on(name, listener);
  const progress: Progress = {};
  try {
    let reason: string | null;
    try {
      reason = await Promise.race([writeAndCheck(change, progress), interrupted]);
    } catch (error) {
      reason = reasonOf(error);
    }
    if (reason === null) return { ok: true };
    const outcome = await takeBack(change, progress);
    const inline = progress.inline && { inlineTable: progress.inline.table };
    return { ok: false, reason, ...outcome, ...inline, ...(signal && { signal }) };
  } finally {
    for (const [name, listener] of listeners) signals.off(name, listener);
  }
}
