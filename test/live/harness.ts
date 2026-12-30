/**
 * Runs a stock Codex in a pseudo-terminal against a mock model server, inside a throwaway home,
 * and reads its screen. See README.md in this folder.
 */
import { Terminal } from "@xterm/headless";
import { writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { createHome, type Home } from "./home";
import { mockModel, type ModelRequest } from "./mock-model";
import { ended, stopRun, type Stopped } from "./processes";
import { windowsJob } from "./windows-job";
import { readView, type View } from "./screen";

export { createHome, type Home } from "./home";
export type { ModelRequest } from "./mock-model";
export { isUnderTest, stockCodex } from "./stock";
export type { Cell, View } from "./screen";

const STEP_TIMEOUT = 20_000;
/** `sockaddr_un.sun_path` on macOS, which the background server's socket has to fit in. */
const SOCKET_PATH_LIMIT = 104;
const MODEL = "gpt-5.6-terra";

export type Step =
  | { readonly waitFor: string; readonly timeoutMs?: number }
  | { readonly waitGone: string; readonly timeoutMs?: number }
  | { readonly send: string }
  | { readonly waitUntil: (screen: string) => boolean; readonly label: string; readonly timeoutMs?: number }
  | { readonly pause: number }
  | { readonly shot: string }
  /** Something done outside Codex while it runs, such as an edit in the project. */
  | { readonly run: () => unknown };

export interface RunOptions {
  /** From `stockCodex`. */
  readonly codex: string;
  readonly columns: number;
  readonly rows: number;
  readonly steps: readonly Step[];
  /** Made and removed by the run when absent. One run per home at a time. */
  readonly home?: Home;
  readonly args?: readonly string[];
  /** Keep the home's own `config.toml`, made with `codexConfig`; only the mock's address is passed in. */
  readonly keepConfig?: boolean;
  /** TOML added to the harness's `config.toml`. */
  readonly config?: string;
  readonly env?: Readonly<Record<string, string>>;
  /** Let Codex use its background server. Needs a `short` home. */
  readonly daemon?: boolean;
}

export interface RunResult {
  /** The home the run used. */
  readonly root: string;
  readonly ok: boolean;
  /** The step that was not met, and why. */
  readonly failed?: string;
  readonly screen: string;
  readonly shots: Readonly<Record<string, string>>;
  /** The screen with its colours, at the end of the steps. */
  readonly view: View;
  readonly requests: readonly ModelRequest[];
  readonly waits: readonly { readonly step: string; readonly ms: number }[];
  /** Command lines of everything that was running when the steps ended. */
  readonly processes: readonly string[];
  /** Command lines still running after cleanup. Always empty unless cleanup failed. */
  readonly leftovers: readonly string[];
}

/**
 * The caller's TOML sits between the top-level keys and the tables, so it may add either.
 * The migration notice keeps Codex from opening on a model picker, and plugins are off because
 * they make Codex clone a repository from GitHub in a process that outlives it.
 */
export function codexConfig(port: number, project: string, extra: string): string {
  return `model = "${MODEL}"
model_provider = "mock"
suppress_unstable_features_warning = true
check_for_update_on_startup = false
analytics.enabled = false
features.plugins = false
notice.model_migrations."${MODEL}" = "gpt-6-sol"
${extra}
[model_providers.mock]
name = "mock"
base_url = "http://127.0.0.1:${port}/v1"
env_key = "MOCK_KEY"
wire_api = "responses"
requires_openai_auth = false
[projects.${JSON.stringify(project)}]
trust_level = "trusted"
`;
}

interface Session {
  readonly job?: ReturnType<typeof windowsJob>;
  readonly codex: Bun.Subprocess;
  readonly screen: () => string;
  readonly view: () => View;
  /** Resolves once everything received so far is on the screen. */
  readonly drawn: () => Promise<void>;
}

function startCodex(options: RunOptions, home: Home): Session {
  const { columns: cols, rows } = options;
  const term = new Terminal({ cols, rows, allowProposedApi: true, scrollback: 0 });
  const args = [...(options.daemon ? [] : ["--no-daemon"]), ...(options.args ?? [])];
  const job = process.platform === "win32" ? windowsJob() : undefined;
  let codex: Bun.Subprocess;
  try {
    codex = Bun.spawn([...(job?.launcher ?? []), options.codex, ...args], {
      cwd: home.project,
      // The stock folder leads PATH so that a `codex` looked up by name is this one.
      env: { ...home.env, PATH: `${dirname(options.codex)}${delimiter}${home.env.PATH}`, MOCK_KEY: "mock", ...options.env },
      terminal: {
        cols,
        rows,
        data: (_terminal, data) => term.write(data),
      },
    });
  } catch (error) {
    job?.close();
    throw error;
  }
  // Codex asks the terminal questions, such as where the cursor is, and waits for the answers.
  term.onData((reply) => codex.terminal!.write(reply));
  const screen = (): string => {
    const buffer = term.buffer.active;
    return Array.from({ length: rows }, (_, i) => buffer.getLine(buffer.viewportY + i)?.translateToString(true) ?? "").join("\n");
  };
  const view = (): View => readView(term);
  return { job, codex, screen, view, drawn: () => new Promise((resolve) => term.write("", resolve)) };
}

/** The reason the text did not appear or go away, or undefined when it did. */
async function waitForScreen(session: Session, met: () => boolean, timeoutMs: number): Promise<string | undefined> {
  const until = Date.now() + timeoutMs;
  while (!met()) {
    if (ended(session.codex)) {
      await session.drawn();
      return met() ? undefined : `codex exited with ${session.codex.signalCode ?? session.codex.exitCode}`;
    }
    if (Date.now() >= until) return `not met in ${timeoutMs} ms`;
    await Bun.sleep(50);
  }
  return undefined;
}

type Played = Pick<RunResult, "ok" | "failed" | "shots" | "waits">;

type Wait = Extract<Step, { readonly timeoutMs?: number }>;

function condition(session: Session, step: Wait): { readonly name: string; readonly met: () => boolean } {
  if ("waitUntil" in step) return { name: `waitUntil ${step.label}`, met: () => step.waitUntil(session.screen()) };
  const gone = "waitGone" in step;
  const text = gone ? step.waitGone : step.waitFor;
  return { name: `${gone ? "waitGone" : "waitFor"} ${text}`, met: () => session.screen().includes(text) !== gone };
}

async function play(session: Session, steps: readonly Step[]): Promise<Played> {
  const shots: Record<string, string> = {};
  const waits: { step: string; ms: number }[] = [];
  for (const step of steps) {
    if ("send" in step) session.codex.terminal!.write(step.send);
    else if ("pause" in step) await Bun.sleep(step.pause);
    else if ("run" in step) await step.run();
    else if ("shot" in step) shots[step.shot] = session.screen();
    else {
      const { name, met } = condition(session, step);
      const started = Date.now();
      const reason = await waitForScreen(session, met, step.timeoutMs ?? STEP_TIMEOUT);
      if (reason) return { ok: false, failed: `${name}: ${reason}`, shots, waits };
      waits.push({ step: name, ms: Date.now() - started });
    }
  }
  return { ok: true, shots, waits };
}

/** The run's isolation rests on these, so a caller may not point them anywhere else. */
function refuseHomeVariables(env: Readonly<Record<string, string>>): void {
  const name = Object.keys(env).find((key) => /^(HOME|CODEX_HOME|USERPROFILE|APPDATA|LOCALAPPDATA|TEMP|TMP|TMPDIR|XDG_.*)$/i.test(key));
  if (name) throw new Error(`env may not set ${name}: the run's home decides it`);
}

async function stopServer(options: RunOptions, home: Home): Promise<void> {
  if (!options.daemon) return;
  await Bun.spawn([options.codex, "app-server", "daemon", "stop"], { env: home.env, stdout: "ignore", stderr: "ignore", timeout: 10_000 }).exited;
}

type Observed = Played & Pick<RunResult, "screen" | "view"> & Stopped;

/** Plays the steps in a fresh Codex, and stops everything it started whether or not they succeed. */
async function session(options: RunOptions, home: Home): Promise<Observed> {
  const running = startCodex(options, home);
  let played: Played;
  let screen: string;
  let view: View;
  let stopped: Stopped;
  try {
    played = await play(running, options.steps);
    await running.drawn();
    screen = running.screen();
    view = running.view();
  } finally {
    try {
      stopped = await stopRun({ job: running.job, root: home.root, codex: running.codex, stopServer: () => stopServer(options, home) });
    } finally {
      running.codex.terminal!.close();
    }
  }
  return { ...played, screen, view, ...stopped };
}

export async function runCodex(options: RunOptions): Promise<RunResult> {
  refuseHomeVariables(options.env ?? {});
  const home = options.home ?? createHome({ short: options.daemon });
  try {
    const socket = join(home.codexHome, "app-server-control", "app-server-control.sock");
    if (options.daemon && socket.length >= SOCKET_PATH_LIMIT) throw new Error(`the background server needs a short home: ${socket}`);
    const model = mockModel();
    try {
      const address = `model_providers.mock.base_url="http://127.0.0.1:${model.port}/v1"`;
      if (!options.keepConfig) writeFileSync(join(home.codexHome, "config.toml"), codexConfig(model.port, home.project, options.config ?? ""));
      const args = options.keepConfig ? ["-c", address, ...(options.args ?? [])] : options.args;
      const observed = await session({ ...options, args }, home);
      return { root: home.root, ...observed, requests: [...model.requests] };
    } finally {
      model.stop();
    }
  } finally {
    if (!options.home) await home.remove();
  }
}
