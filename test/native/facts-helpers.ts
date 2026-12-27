/** Shared by the facts tests: a throwaway repository, a clock and a FactReader over fake programs. */
import { afterEach, beforeEach, jest } from "bun:test";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BackgroundFacts } from "../../src/native/background";
import { FactReader, type Needs, type ReadRequest } from "../../src/native/facts";
import type { ProgramRequest, ProgramRunner } from "../../src/native/run-program";
import type { CommandResult } from "../../src/widgets/shared/command-runner";
import { tmpEnv } from "../helpers";

const ISOLATED_KEYS = ["HOME", "XDG_CONFIG_HOME", "GIT_CONFIG_NOSYSTEM"] as const;
export const NOTHING: Needs = { pr: false, json: false, memory: false, width: false };
export const JSON_NEEDS: Needs = { ...NOTHING, json: true };
export const PR_NEEDS: Needs = { ...NOTHING, pr: true };
export const SYMBOLIC_REF = ["symbolic-ref", "HEAD"];

export const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                    30941.
Pages active:                              512345.
Pages inactive:                               534720.
Pages wired down:                          123456.
`;
export const VM_USED = (512345 + 123456) * 16384;

/** Filled in before each test; `time` is the clock every reader uses. */
export const sandbox = { root: "", repo: "", time: 0 };

export function useSandbox(): void {
  let saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    sandbox.root = realpathSync(tmpEnv().root);
    saved = Object.fromEntries(ISOLATED_KEYS.map((key) => [key, process.env[key]]));
    Object.assign(process.env, {
      HOME: sandbox.root,
      XDG_CONFIG_HOME: join(sandbox.root, ".config"),
      GIT_CONFIG_NOSYSTEM: "1",
    });
    sandbox.repo = join(sandbox.root, "repo");
    mkdirSync(join(sandbox.repo, ".git"), { recursive: true });
    writeFileSync(join(sandbox.repo, ".git", "HEAD"), "ref: refs/heads/main\n");
    sandbox.time = 1_000_000;
  });

  afterEach(() => {
    jest.useRealTimers();
    for (const key of ISOLATED_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    rmSync(sandbox.root, { recursive: true, force: true });
  });
}

export const ok = (stdout = ""): CommandResult => ({ status: 0, signal: null, stdout });
export const exit = (status: number, stderr?: string): CommandResult => ({
  status,
  signal: null,
  stdout: "",
  ...(stderr === undefined ? {} : { stderr }),
});
export const KILLED: CommandResult = { status: null, signal: "SIGKILL", stdout: "" };

/** A program that runs until it is killed. */
export const hang = (request: ProgramRequest): Promise<CommandResult> =>
  new Promise((resolve) => request.signal.addEventListener("abort", () => resolve(KILLED)));

export const settle = async () => {
  for (let i = 0; i < 3; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

/** The Git subcommand and what follows it, without the hardening `-c` pairs. */
export function gitArgs(request: ProgramRequest): string[] {
  let start = 0;
  while (request.args[start] === "-c") start += 2;
  return request.args.slice(start);
}

/** A repository on `branch`, with an open pull request and commands that print "out". */
export function answers(request: ProgramRequest, branch = "main"): CommandResult {
  if (request.file === "git") return gitArgs(request)[0] === "symbolic-ref" ? ok(`refs/heads/${branch}\n`) : exit(1);
  if (request.file === "gh") return ok('{"number":7,"state":"OPEN"}');
  if (request.file === "vm_stat") return ok(VM_STAT);
  return ok("out\n");
}

export const thread = (cwd: string | undefined = sandbox.repo, id = "t1") => ({ id, cwd });

export function reader(
  script: (request: ProgramRequest) => CommandResult | Promise<CommandResult> = answers,
  platform: NodeJS.Platform = "darwin"
) {
  const calls: ProgramRequest[] = [];
  const run: ProgramRunner = async (request) => {
    calls.push(request);
    return script(request);
  };
  const facts = new FactReader({
    background: new BackgroundFacts({ now: () => sandbox.time }),
    run,
    env: { HOME: sandbox.root, MARKER: "yes" },
    hostname: "box",
    now: () => sandbox.time,
    platform,
  });
  const read = (needs: Needs = NOTHING, extra: Partial<ReadRequest> = {}) =>
    facts.read({ snapshot: {}, thread: thread(), needs, revision: "r", ...extra });
  const ran = (file: string) => calls.filter((call) => call.file === file);
  return { facts, calls, ran, read };
}
