import { spawnSync } from "node:child_process";
import type { Env, Runner } from "./env";
import { resolvePaths, type Paths } from "./paths";

export interface Context {
  readonly env: Env;
  readonly paths: Paths;
  readonly run: Runner;
  now(): Date;
  /** User-facing lines (stdout). */
  say(line: string): void;
}

export function realContext(env: Env, io: { say(line: string): void }): Context {
  const run: Runner = (cmd, args, opts) => {
    const r = spawnSync(cmd, args, {
      encoding: "utf8",
      stdio: opts?.interactive ? "inherit" : "pipe",
      env: opts?.env ? { ...process.env, ...opts.env } : process.env,
      cwd: opts?.cwd,
      maxBuffer: 64 * 1024 * 1024,
      ...(opts?.timeoutMs === undefined ? {} : { timeout: opts.timeoutMs, killSignal: "SIGKILL" as const }),
    });
    return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
  };
  return { env, paths: resolvePaths(env), run, now: () => new Date(), say: io.say };
}
