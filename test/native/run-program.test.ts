import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runProgram, type ProgramRequest } from "../../src/native/run-program";
import { MAX_OUTPUT_BYTES } from "../../src/widgets/shared/command-runner";
import { tmpEnv } from "../helpers";

const sh = (script: string, extra: Partial<ProgramRequest> = {}) =>
  runProgram({ file: "/bin/sh", args: ["-c", script], signal: new AbortController().signal, ...extra });

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until(condition: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) return false;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return true;
}

describe("runProgram", () => {
  it("returns stdout and status", async () => {
    expect(await sh("printf hello; exit 3")).toEqual({ status: 3, signal: null, stdout: "hello", errorCode: undefined });
  });

  it("returns stderr only when asked", async () => {
    expect((await sh("echo oops >&2")).stderr).toBeUndefined();
    expect((await sh("printf out; echo oops >&2", { stderr: true }))).toMatchObject({ stdout: "out", stderr: "oops\n" });
  });

  it("keeps at most MAX_OUTPUT_BYTES of stderr without failing the run", async () => {
    const result = await sh("yes | head -c 200000 >&2; printf out", { stderr: true });
    expect(result).toMatchObject({ status: 0, stdout: "out", errorCode: undefined });
    expect(result.stderr!.length).toBe(MAX_OUTPUT_BYTES);
  });

  it("uses cwd, env, shell and encoding", async () => {
    const { root } = tmpEnv();
    const result = await runProgram({
      file: 'printf "$WORD"; ls -d .',
      args: [],
      shell: true,
      cwd: root,
      env: { WORD: "\\351", PATH: "/bin:/usr/bin" },
      encoding: "latin1",
      signal: new AbortController().signal,
    });
    expect(result.stdout).toBe("\u00e9.\n");
  });

  it("passes input on stdin", async () => {
    expect((await sh("cat", { input: "from stdin" })).stdout).toBe("from stdin");
  });

  it("reports a missing program as ENOENT", async () => {
    const result = await runProgram({ file: "/nonexistent/program", args: [], signal: new AbortController().signal });
    expect(result).toEqual({ status: null, signal: null, stdout: "", errorCode: "ENOENT" });
  });

  it("reports arguments the system refuses instead of rejecting", async () => {
    const result = await runProgram({ file: "/bin/sh", args: ["a\0b"], signal: new AbortController().signal });
    expect(result.status).toBeNull();
    expect(result.errorCode).toBeDefined();
  });

  it("kills the whole process group on abort", async () => {
    const { root } = tmpEnv();
    const pidFile = join(root, "pid");
    const controller = new AbortController();
    const running = sh(`sleep 30 & echo $! ; echo $! > "${pidFile}"; wait`, { signal: controller.signal });
    expect(await until(() => existsSync(pidFile) && readFileSync(pidFile, "utf8").endsWith("\n"), 2_000)).toBe(true);
    const pid = Number(readFileSync(pidFile, "utf8"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    controller.abort();
    const result = await running;
    expect(result.signal).toBe("SIGKILL");
    expect(result.status).toBeNull();
    expect(result.stdout).toBe(`${pid}\n`);
    expect(await until(() => !isAlive(pid), 1_000)).toBe(true);
  });

  it("starts nothing when the signal is already aborted", async () => {
    const { root } = tmpEnv();
    const marker = join(root, "ran");
    const result = await sh(`touch "${marker}"`, { signal: AbortSignal.abort() });
    expect(result).toEqual({ status: null, signal: "SIGKILL", stdout: "" });
    expect(existsSync(marker)).toBe(false);
  });

  it("stops at MAX_OUTPUT_BYTES with ENOBUFS", async () => {
    const result = await sh("yes");
    expect(result.errorCode).toBe("ENOBUFS");
    expect(result.stdout.length).toBe(MAX_OUTPUT_BYTES);
  });

  it("a program that closes stdin early does not throw EPIPE", async () => {
    const result = await sh("exec 0<&-; printf ok", { input: "x".repeat(4 * 1024 * 1024) });
    expect(result).toMatchObject({ status: 0, stdout: "ok" });
  });
});
