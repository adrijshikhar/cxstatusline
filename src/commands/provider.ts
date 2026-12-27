/**
 * `cxstatusline provider`: the process Codex starts and keeps for a conversation's footer. Codex
 * does not start it again, so it outlives every failure and ends only when Codex says so.
 */
import { hostname } from "node:os";
import { setFlagsFromString } from "node:v8";
import type { Env } from "../env";
import { BackgroundFacts } from "../native/background";
import { FactReader } from "../native/facts";
import { Footer } from "../native/footer";
import { messageOf } from "../native/message-of";
import { FAILED_FOOTER } from "../native/names";
import { type ProgramRunner, runProgram } from "../native/run-program";
import { serve, type ServerOptions } from "../native/server";
import { settingsReader } from "../native/settings-file";
import { resolvePaths } from "../paths";
import { VERSION } from "../version-info";

const STOP_SIGNALS = ["SIGTERM", "SIGINT", "SIGHUP"] as const;
// How long answers already written may take to leave once we are asked to stop.
const DRAIN_MS = 500;

/**
 * Each program leads its own process group, so it would outlive us: this keeps hold of every
 * running one. After `stop` nothing new starts either.
 */
function stoppable(run: ProgramRunner): { readonly run: ProgramRunner; stop(): void } {
  const running = new Set<AbortController>();
  let stopped = false;
  return {
    run: async (request) => {
      const own = new AbortController();
      const abort = () => own.abort();
      request.signal.addEventListener("abort", abort, { once: true });
      if (stopped || request.signal.aborted) abort();
      running.add(own);
      try {
        return await run({ ...request, signal: own.signal });
      } finally {
        running.delete(own);
        request.signal.removeEventListener("abort", abort);
      }
    },
    stop: () => {
      stopped = true;
      for (const controller of running) controller.abort();
    },
  };
}

/** One line for one failure. It must not throw: it is what handles everything else that does. */
function report(error: unknown, what = ""): void {
  process.stderr.write(`cxstatusline provider: ${what}${messageOf(error).replace(/\s*\n\s*/g, " ")}\n`);
}

/** Reports what nothing else caught and carries on. */
function outliveFailures(): void {
  // A closed stderr would otherwise turn every report into the next failure.
  process.stderr.on("error", () => {});
  process.on("uncaughtException", (error) => report(error));
  process.on("unhandledRejection", (error) => report(error));
}

function footerFor(env: Env, run: ProgramRunner): Footer {
  const paths = resolvePaths(env);
  const facts = new FactReader({
    background: new BackgroundFacts(),
    run,
    env,
    hostname: hostname(),
    now: Date.now,
    platform: process.platform,
  });
  return new Footer({
    settings: settingsReader(paths.settingsFile),
    facts,
    paths,
    now: () => new Date(),
    onError: (error) => report(error, "footer failed: "),
  });
}

/** A provider that cannot be set up still answers: Codex would not start another. */
function rendererFor(env: Env, run: ProgramRunner): ServerOptions["render"] {
  try {
    const footer = footerFor(env, run);
    return (snapshot) => footer.render(snapshot);
  } catch (error) {
    report(error, "footer failed: ");
    return () => FAILED_FOOTER;
  }
}

/** Serves the footer on stdin and stdout until the input ends or a signal asks us to stop. */
export async function runProvider(env: Env): Promise<number> {
  outliveFailures();
  // Under the steady churn of a read a second V8 widens its young generation up to 32 MB, which
  // alone takes the process past 100 MB. Kept narrow, it only collects a little more often.
  setFlagsFromString("--semi-space-growth-factor=1");
  setFlagsFromString("--optimize-for-size");
  const programs = stoppable(runProgram);
  const render = rendererFor(env, programs.run);
  // Ending the input ends `serve`, so a signal and a closed stdin leave the same way.
  for (const signal of STOP_SIGNALS) process.on(signal, () => process.stdin.destroy());
  await serve({
    input: process.stdin,
    output: process.stdout,
    version: VERSION,
    render,
  });
  programs.stop();
  // Nobody may be reading stdout any more, and unsent answers would keep us alive for good.
  // Unreferenced, so that it delays nothing when there is nothing left to send.
  setTimeout(() => process.exit(0), DRAIN_MS).unref();
  return 0;
}
