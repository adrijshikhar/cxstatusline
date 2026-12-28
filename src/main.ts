import type { Env } from "./env";
import { realpathSync } from "node:fs";
import { freemem, platform, totalmem } from "node:os";
import { execFileSync } from "node:child_process";
import { runRender } from "./commands/render";
import { runProvider } from "./commands/provider";
import { runRefreshCommand } from "./commands/refresh-command";
import { VERSION } from "./version-info";
import { resolvePaths } from "./paths";
import { realContext, type Context } from "./context";
import { runImport, undoImport, type ImportDeps } from "./commands/import";
import { runInstall } from "./commands/install";
import { openCodex } from "./native/codex-client";
import { nodePath } from "./native/registration";
import { confirmOnTerminal } from "./utils/interactive";
import { formatChecks } from "./commands/doctor-format";
import { doctor } from "./commands/doctor";
import { hookReply, MOVED, removedCommand } from "./commands/moved";
import { revert } from "./commands/revert";
import { getTerminalWidth } from "./utils/terminal";
import { readMemoryUsage } from "./utils/memory";
import { runUpdateTool, type UpdateToolDeps } from "./commands/update-tool";

export interface MainIo {
  readonly env: Env;
  /** The CLI supplies the real terminal state; embedded tests default to interactive. */
  readonly isTTY?: boolean;
  stdin(): string;
  stdout(s: string): void;
  stderr(s: string): void;
  now(): Date;
}

export interface MainDeps {
  readonly runTUI?: (settingsPath: string) => Promise<void>;
  /**
   * Test seam with the shape of `realContext`. Command dispatch is the thing under test, and a
   * real Context would reach for the owner's own ~/.local, ~/.codex and toolchain to prove it.
   */
  readonly context?: (env: Env, io: { say(line: string): void }) => Context;
  /** Test seam: the real one talks to whatever Codex is on the machine. */
  readonly install?: typeof runInstall;
  readonly updateTool?: (flags: readonly string[], io: MainIo, deps?: UpdateToolDeps) => Promise<number>;
  readonly fetchLatestToolVersion?: () => Promise<string | null>;
}

export const USAGE = `usage: cxstatusline [command]

  (no command)                open the interactive configuration TUI (TTY only)
  render                      read payload v1 on stdin, print one to three ANSI lines
  install [-y|--yes]          turn the footer on in your Codex (-y replaces another footer, updates an old Codex)
  import <layout> [-y|--yes]  take over a layout: its text, a file, or - for stdin; shows it and asks first
  import --undo               go back to the footer from before the import
  update [--check]            update cxstatusline tool to the latest version
  doctor                      say why the footer does not show
  revert                      remove the footer and put Codex back as it was; keep settings
  --version
`;

/** Built lazily: `render` and `--version` must not touch the filesystem beyond settings.json. */
function contextFor(io: MainIo, deps: MainDeps = {}): Context {
  return (deps.context ?? realContext)(io.env, { say: (l) => io.stdout(`${l}\n`) });
}

/** `install [-y|--yes]`: turns the footer on in the user's own Codex. */
async function installCommand(argv: readonly string[], io: MainIo, deps: MainDeps): Promise<number> {
  const flags = argv.slice(1);
  if (flags.some((f) => f !== "-y" && f !== "--yes")) {
    io.stderr(USAGE);
    return 2;
  }
  const ctx = contextFor(io, deps);
  return (deps.install ?? runInstall)({ yes: flags.length > 0 }, {
    env: io.env,
    paths: ctx.paths,
    run: ctx.run,
    script: realpathSync(process.argv[1]!),
    node: nodePath(io.env, process.execPath),
    isTTY: io.isTTY === true,
    say: ctx.say,
    ask: confirmOnTerminal,
    openCodex,
  });
}

/** `import <layout> [-y|--yes]` and `import --undo` */
async function importCommand(argv: readonly string[], io: MainIo): Promise<number> {
  const isYes = (arg: string): boolean => arg === "-y" || arg === "--yes";
  const [source, ...more] = argv.slice(1).filter((arg) => !isYes(arg));
  const yes = argv.some(isYes);
  if (source === undefined || more.length > 0 || (source === "--undo" ? yes : source !== "-" && source.startsWith("-"))) {
    io.stderr(USAGE);
    return 2;
  }
  const deps: ImportDeps = {
    settingsFile: resolvePaths(io.env).settingsFile,
    isTTY: io.isTTY === true,
    terminalWidth: getTerminalWidth(),
    stdin: () => io.stdin(),
    say: (line) => io.stdout(`${line}\n`),
    ask: confirmOnTerminal,
  };
  return source === "--undo" ? undoImport(deps) : runImport(source, yes, deps);
}

/** `update` updates cxstatusline itself to the latest version. */
async function updateCommand(argv: readonly string[], io: MainIo, deps: MainDeps): Promise<number> {
  const flags = argv.slice(1);
  const allowed = new Set(["--check", "-h", "--help"]);
  if (flags.some((f) => !allowed.has(f))) {
    io.stderr(USAGE);
    return 2;
  }
  const updater = deps.updateTool ?? runUpdateTool;
  return updater(flags, io, { fetchLatestVersion: deps.fetchLatestToolVersion });
}

/** What Codex's old SessionStart hook still runs. Its payload is read, so Codex can finish writing. */
function hookCommand(io: MainIo): number {
  io.stdin();
  const reply = hookReply(io.env);
  if (reply) io.stdout(`${reply}\n`);
  return 0;
}

async function doctorCommand(io: MainIo, deps: MainDeps): Promise<number> {
  const ctx = contextFor(io, deps);
  const checks = await doctor({
    env: io.env,
    paths: ctx.paths,
    run: ctx.run,
    script: realpathSync(process.argv[1]!),
    openCodex,
    now: ctx.now,
  });
  io.stdout(formatChecks(checks));
  return checks.some((check) => check.level === "bad") ? 1 : 0;
}

export async function main(argv: readonly string[], io: MainIo, deps: MainDeps = {}): Promise<number> {
  const [cmd] = argv;
  if (cmd === "--internal-refresh-command") {
    const key = argv[1];
    return key ? runRefreshCommand(key, { env: io.env }) : 2;
  }
  if (cmd === undefined) {
    if (io.isTTY === false) {
      io.stderr(USAGE);
      return 2;
    }
    // Loaded here so that no other command, the long-lived `provider` above all, runs the editor.
    const runTUI = deps.runTUI ?? (await import("./tui/App")).runTUI;
    await runTUI(resolvePaths(io.env).settingsFile);
    return 0;
  }
  if (cmd === "--version" || cmd === "-V") {
    io.stdout(`cxstatusline ${VERSION}\n`);
    return 0;
  }
  const removed = removedCommand(argv);
  if (removed !== null) {
    io.stderr(`${removed}\n`);
    return 2;
  }
  if (cmd === "render") {
    const r = await runRender(io.stdin(), {
      env: io.env,
      now: io.now(),
      terminalWidth: getTerminalWidth(),
      freeMemoryBytes: freemem(),
      memoryUsage: readMemoryUsage({ platform, totalmem, freemem, execFileSync }, io.now().getTime()),
    });
    if (r.stderr) io.stderr(r.stderr);
    if (r.stdout) io.stdout(r.stdout);
    return r.code;
  }
  if (cmd === "provider") return runProvider(io.env);
  if (cmd === "hook" && argv.length === 1) return hookCommand(io);
  // The old hook starts this in the background when it sees a new Codex: nothing is left to fetch.
  if (cmd === "hook" && argv[1] === "acquire" && argv.length === 2) return 0;
  if (cmd === "upgrade") {
    io.stdout(`${MOVED}\n`);
    return 0;
  }
  if (cmd === "update") return updateCommand(argv, io, deps);
  if (cmd === "install") return installCommand(argv, io, deps);
  if (cmd === "import") return importCommand(argv, io);
  if (cmd === "doctor") return doctorCommand(io, deps);
  if (cmd === "revert") {
    const result = await revert(contextFor(io, deps));
    for (const a of result.actions) io.stdout(`${a}\n`);
    return result.code;
  }
  io.stderr(USAGE);
  return 2;
}
