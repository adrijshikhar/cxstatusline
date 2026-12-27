/** What `install` and `doctor` both do: find the Codex that counts and try the footer provider. */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { resolveUpstream } from "../codex/upstream";
import type { Env, Runner } from "../env";
import { isOurLauncher, isOurWrapper } from "../legacy/patched-setup";
import { stop } from "../native/codex-client";
import { FAILED_FOOTER, RESOURCE_URI, TOOL_NAME } from "../native/names";
import { SNAPSHOT_KEY } from "../native/server";
import type { Paths } from "../paths";
import { word } from "../sh";
import { compareSemver, parseSemver } from "../version";

export const MINIMUM_CODEX = "0.178.0";
export const TIMEOUT_MS = 10_000;
const STDERR_KEPT = 2_000;
const NO_CODEX = "no upstream Codex found (nothing named codex on PATH outside ~/.local/bin, and the launcher there is not a symlink)";
/** What Codex gives an MCP server of its own environment; the check must see no more than that. */
const CODEX_PASSES = [
  "HOME", "LOGNAME", "PATH", "SHELL", "USER", "__CF_USER_TEXT_ENCODING", "LANG", "LC_ALL", "TERM", "TMPDIR", "TZ",
];

export const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The one Codex that counts, for `install`, `doctor` and `revert`. */
export function codexToUse({ paths, env }: { paths: Paths; env: Env }): { readonly bin: string } | { readonly problem: string } {
  // The patched Codex can still edit its configuration, and may be the only one until 0.26.0 takes it out.
  const bin = resolveUpstream(paths, env, isOurWrapper) ?? (isOurLauncher(paths.wrapperPath) ? paths.wrapperPath : null);
  return bin ? { bin } : { problem: NO_CODEX };
}

export interface DaemonNote {
  readonly text: string;
  /** The server is too old for the footer. */
  readonly old: boolean;
}

/**
 * What to say about Codex's background server, or null. Only a server the daemon manages can be
 * stopped with `daemon stop`, and only that one names a backend. Asked, never stopped, because
 * stopping it can interrupt running work.
 */
export function daemonNote(bin: string, run: Runner): DaemonNote | null {
  const { status, stdout } = run(bin, ["app-server", "daemon", "version"], { timeoutMs: TIMEOUT_MS });
  if (status !== 0) return null;
  let answer: { backend?: unknown; appServerVersion?: unknown };
  try {
    answer = JSON.parse(stdout) as typeof answer;
  } catch {
    return null;
  }
  const stop = typeof answer?.backend === "string" ? `\`${word(bin)} app-server daemon stop\`. This can interrupt running work.` : null;
  const version = typeof answer?.appServerVersion === "string" ? parseSemver(answer.appServerVersion) : null;
  if (version && compareSemver(version, parseSemver(MINIMUM_CODEX)!) < 0) {
    const said = `Codex's background server is version ${version.raw}, older than ${MINIMUM_CODEX}, so the footer stays mostly empty until the server is stopped once`;
    return { old: true, text: stop === null ? `${said}.` : `${said}: ${stop}` };
  }
  return stop === null ? null : {
    old: false,
    text: `If a conversation opened before the installation shows no footer, stop Codex's background server once with ${stop}`,
  };
}

/** The environment Codex would start a server in: what it passes on, the names asked for, the fixed values. */
export function serverEnv(env: Env, names: readonly string[], fixed: Readonly<Record<string, string>> = {}): NodeJS.ProcessEnv {
  const passed = [...CODEX_PASSES, ...names]
    .flatMap((name) => (env[name] === undefined ? [] : [[name, env[name]] as const]));
  return { ...Object.fromEntries(passed), ...fixed };
}

interface Answer {
  readonly id?: number;
  readonly result?: {
    readonly tools?: readonly { readonly name?: string }[];
    readonly contents?: readonly { readonly text?: unknown }[];
  };
}

const CHECK_REQUESTS = [
  { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {} } },
  { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
  // A sample snapshot with no folder, so the check starts no Git work.
  { jsonrpc: "2.0", id: 3, method: "resources/read", params: { uri: RESOURCE_URI, _meta: { [SNAPSHOT_KEY]: { thread: { id: "cxstatusline-check" } } } } },
];

/** Resolves with an answer to each request; rejects when the program is gone or too slow. */
function exchange(child: ChildProcessWithoutNullStreams, timeoutMs: number): Promise<ReadonlyMap<number, Answer>> {
  const answers = new Map<number, Answer>();
  let stderr = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const all = new Promise<ReadonlyMap<number, Answer>>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`it did not answer in ${timeoutMs} ms`)), timeoutMs);
    child.on("error", reject);
    child.stdin.on("error", () => {}); // a program that already left is reported by "close"
    child.stderr.on("data", (chunk) => { stderr = `${stderr}${chunk}`.slice(-STDERR_KEPT); });
    child.on("close", () => reject(new Error(`it exited${stderr.trim() ? `: ${stderr.trim()}` : ""}`)));
    createInterface({ input: child.stdout }).on("line", (line) => {
      try {
        const answer = JSON.parse(line) as Answer;
        if (answer.id !== undefined) answers.set(answer.id, answer);
      } catch {
        reject(new Error(`it printed something that is not a message: ${line}`));
      }
      if (answers.size === CHECK_REQUESTS.length) resolve(answers);
    });
    for (const request of CHECK_REQUESTS) child.stdin.write(`${JSON.stringify(request)}\n`);
  });
  return all.finally(() => clearTimeout(timer));
}

function answerProblem(answers: ReadonlyMap<number, Answer>): string | null {
  if (!answers.get(1)?.result) return "it did not start";
  if (!answers.get(2)?.result?.tools?.some((tool) => tool.name === TOOL_NAME)) return "it did not list the footer tool";
  const text = answers.get(3)?.result?.contents?.[0]?.text;
  if (typeof text !== "string") return "it did not give a footer";
  return text.includes(FAILED_FOOTER) ? "it could not draw a footer" : null;
}

/** Starts a footer provider and asks it what Codex would. Null when it answers well. */
export async function providerProblem(command: string, args: readonly string[], env: NodeJS.ProcessEnv, timeoutMs: number): Promise<string | null> {
  try {
    const child = spawn(command, [...args], { env, stdio: ["pipe", "pipe", "pipe"] });
    // A program that never started reports "error" and never "exit".
    const exited = new Promise((resolve) => child.once("exit", resolve).once("error", resolve));
    try {
      return answerProblem(await exchange(child, timeoutMs));
    } finally {
      // Asked to leave first: the provider then stops the user's commands it started.
      await stop(child, exited);
    }
  } catch (error) {
    return reasonOf(error);
  }
}
