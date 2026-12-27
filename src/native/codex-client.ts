import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { VERSION } from "../version-info";

export interface CodexClient {
  request(method: string, params: object): Promise<unknown>;
  close(): Promise<void>;
}

const CLOSE_GRACE_MS = 1_000;
const STDERR_KEPT = 2_000;

interface Waiting {
  resolve(result: unknown): void;
  reject(error: Error): void;
}

/** True when `done` settles within `ms`. */
async function within(done: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((resolve) => { timer = setTimeout(resolve, ms, false); });
  const result = await Promise.race([done.then(() => true), late]);
  clearTimeout(timer);
  return result;
}

/** Closed input is how a server is asked to leave; the signals are for one that does not. */
export async function stop(child: ChildProcessWithoutNullStreams, exited: Promise<unknown>): Promise<void> {
  child.stdin.end();
  if (!(await within(exited, CLOSE_GRACE_MS))) {
    child.kill("SIGTERM");
    if (!(await within(exited, CLOSE_GRACE_MS))) child.kill("SIGKILL");
    await exited;
  }
  // A grandchild may still hold the pipes, which would keep our own process alive.
  child.stdout.destroy();
  child.stderr.destroy();
}

/** Resolves once the program is gone; `fail` hears why, from a failed start or from what it printed. */
function watch(child: ChildProcessWithoutNullStreams, fail: (error: Error) => void): Promise<void> {
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr = `${stderr}${chunk}`.slice(-STDERR_KEPT); });
  // A write to a program that already left is reported by "close".
  child.stdin.on("error", () => {});
  child.on("error", fail);
  // "close", unlike "exit", comes after the last of stderr has been read.
  child.on("close", (code, signal) => {
    const said = stderr.trim();
    fail(new Error(`codex app-server exited (${code ?? signal})${said ? `: ${said}` : ""}`));
  });
  return new Promise((resolve) => {
    child.once("exit", () => resolve());
    child.once("error", () => resolve());
  });
}

function answer(waiting: ReadonlyMap<number, Waiting>, line: string): void {
  let message: { id?: number; method?: string; result?: unknown; error?: { message?: string } };
  try { message = JSON.parse(line); } catch { return; }
  // Codex's own requests carry ids that can equal ours; only an answer has no method.
  if (message?.method !== undefined || message?.id === undefined) return;
  const pending = waiting.get(message.id);
  if (!pending) return;
  if (message.error) pending.reject(new Error(message.error.message ?? "refused"));
  else pending.resolve(message.result);
}

/** One JSON object per line, each way. */
function connect(child: ChildProcessWithoutNullStreams, timeoutMs: number) {
  const waiting = new Map<number, Waiting>();
  let lastId = 0;
  let gone: Error | null = null;
  const fail = (error: Error): void => {
    gone ??= error;
    for (const pending of waiting.values()) pending.reject(gone);
  };
  const exited = watch(child, fail);
  createInterface({ input: child.stdout }).on("line", (line) => answer(waiting, line));
  const send = (message: object): void => { child.stdin.write(`${JSON.stringify(message)}\n`); };

  const request = async (method: string, params: object): Promise<unknown> => {
    if (gone) throw gone;
    const id = ++lastId;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await new Promise((resolve, reject) => {
        const refused = (error: Error) => reject(error === gone ? error : new Error(`${method}: ${error.message}`));
        waiting.set(id, { resolve, reject: refused });
        timer = setTimeout(() => reject(new Error(`codex app-server did not answer ${method} in ${timeoutMs} ms`)), timeoutMs);
        send({ id, method, params });
      });
    } finally {
      clearTimeout(timer);
      waiting.delete(id);
    }
  };
  const close = (): Promise<void> => {
    fail(new Error("codex app-server is closed"));
    return stop(child, exited);
  };
  return { request, notify: (method: string) => send({ method }), close };
}

/** Starts `<bin> app-server` and says hello. The caller must `close` the client. */
export async function openCodex(bin: string, env: NodeJS.ProcessEnv, timeoutMs = 10_000): Promise<CodexClient> {
  const peer = connect(spawn(bin, ["app-server"], { env, stdio: ["pipe", "pipe", "pipe"] }), timeoutMs);
  try {
    await peer.request("initialize", {
      clientInfo: { name: "cxstatusline", version: VERSION },
      capabilities: { experimentalApi: true },
    });
    peer.notify("initialized");
  } catch (error) {
    await peer.close();
    throw error;
  }
  return { request: peer.request, close: peer.close };
}
