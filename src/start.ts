/**
 * dist/cxstatusline.js. It only picks what to load, so that the footer process, which lives for
 * hours, never compiles the rest of the CLI. npm's `bin`, old launchers and users' Codex
 * configuration point here: nothing but Node's own modules, and no failure left to Node.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const argv = process.argv.slice(2);
/** The bare `hook` invocation Codex runs. It must exit 0 no matter what happens. */
const isHook = argv.length === 1 && argv[0] === "hook";

/** A file beside this one. Links to it are everywhere, so beside the file and not the link. */
const beside = (name: string): string => new URL(name, pathToFileURL(realpathSync(new URL(import.meta.url)))).href;

const oneLine = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/\s*\n\s*/g, " ");

/** The footer from its own small file; undefined sends a damaged install to the one in main.js. */
async function lightProvider() {
  try {
    const { runProvider } = (await import(beside("provider.js"))) as typeof import("./commands/provider");
    if (typeof runProvider !== "function") throw new Error("it has no runProvider");
    return runProvider;
  } catch (e) {
    process.stderr.write(`cxstatusline provider: provider.js did not load: ${oneLine(e)}\n`);
    return undefined;
  }
}

function report(what: string): void {
  if (isHook) process.stdout.write(`${JSON.stringify({ systemMessage: `cxstatusline hook error: ${what}` })}\n`);
  else process.stderr.write(`cxstatusline: ${what}\n`);
  process.exitCode = isHook ? 0 : 1;
}

const damaged = (cause: string): string =>
  `this cxstatusline installation is damaged, reinstall it with npm install -g cxstatusline (${cause})`;

/** A file that is gone or cut off. Anything else is a failure that a new install would meet again. */
const isLoadFailure = (e: unknown): boolean =>
  e instanceof SyntaxError || (e as { code?: unknown } | null)?.code === "ERR_MODULE_NOT_FOUND";

/** main.js runs the command and sets the exit code itself. */
async function runMain(): Promise<void> {
  const main = (await import(beside("main.js"))) as Partial<typeof import("./cli")>;
  // An empty file, or one cut off between two statements, loads and does nothing.
  if (!main.loaded) report(damaged("main.js is incomplete"));
}

async function start(): Promise<void> {
  if (argv.length === 1 && argv[0] === "provider") {
    const runProvider = await lightProvider();
    if (runProvider) {
      process.exitCode = await runProvider(process.env);
      return;
    }
  }
  await runMain().catch((e) => report(isLoadFailure(e) ? damaged(oneLine(e)) : oneLine(e)));
}

start().catch((e) => report(oneLine(e)));
