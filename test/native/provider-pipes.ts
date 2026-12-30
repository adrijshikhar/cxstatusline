import { spawn } from "node:child_process";
import type { Env } from "../../src/env";

const LIMIT = 128 * 1024;

// Reset at the cap instead of copying the entire buffer for every read.
function append(previous: string, chunk: string) {
  return previous.length + chunk.length > LIMIT ? chunk.slice(-LIMIT) : previous + chunk;
}

/** One outstanding request at a time. */
export function providerPipes(executable: string, args: string[], env: Env, cwd?: string) {
  const child = spawn(executable, args, { env, cwd });
  const out = { stdout: "", stderr: "" };
  let failure: Error | undefined;
  let pending: { id: number | null; resolve: (answer: any) => void; reject: (error: Error) => void } | undefined;
  let unfinished = "";

  function fail(error: Error) {
    failure ??= error;
    pending?.reject(failure);
    pending = undefined;
  }

  child.on("error", fail);
  child.stdin.on("error", fail);
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    out.stderr = append(out.stderr, chunk);
  });
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    out.stdout = append(out.stdout, chunk);
    const lines = (unfinished + chunk).split("\n");
    unfinished = lines.pop()!;
    if (unfinished.length > LIMIT) {
      unfinished = "";
      return fail(new Error("oversized provider reply"));
    }
    for (const line of lines) {
      try {
        const answer = JSON.parse(line);
        if (!pending || answer?.jsonrpc !== "2.0" || answer.id !== pending.id) {
          throw new Error(`unexpected provider reply: ${line.slice(0, 256)}`);
        }
        pending.resolve(answer);
        pending = undefined;
      } catch (error) {
        fail(error as Error);
      }
    }
  });
  // 'close' follows the last output, including any unexpected reply after EOF.
  const exited = new Promise<{ code: number | null; signal: string | null }>((resolve) => {
    child.on("close", (code, signal) => {
      if (pending || unfinished) fail(new Error(`incomplete provider reply; stderr: ${out.stderr}`));
      resolve({ code, signal });
    });
  });

  async function send(id: number | null, line: string) {
    if (failure) throw failure;
    if (pending || child.stdin.destroyed || child.exitCode !== null) throw new Error("provider unavailable");
    const timer = setTimeout(() => fail(new Error(`no reply to ${id}; stderr: ${out.stderr}`)), 5_000);
    try {
      return await new Promise<any>((resolve, reject) => {
        pending = { id, resolve, reject };
        child.stdin.write(line);
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async function finish() {
    if (child.exitCode !== null || child.signalCode || child.stdin.destroyed) throw new Error("provider exited before EOF");
    child.stdin.end();
    const timeout = AbortSignal.timeout(5_000);
    const late = new Promise<never>((_, reject) => {
      timeout.onabort = () => reject(new Error("provider did not exit after EOF"));
    });
    try {
      const { code, signal } = await Promise.race([exited, late]);
      if (failure) throw failure;
      if (code !== 0 || signal) throw new Error(`provider exit: ${code} ${signal}; stderr: ${out.stderr}`);
    } finally {
      timeout.onabort = null;
    }
  }
  return { child, out, send, exited, finish };
}
