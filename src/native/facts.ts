/**
 * What the footer needs that Codex does not send: Git, the pull request, memory, the terminal's
 * width and the user's own commands. Every answer is what is already known; BackgroundFacts finds
 * out the rest.
 */
import { freemem, totalmem } from "node:os";
import { isAbsolute } from "node:path";
import type { BackgroundSource } from "../types/RenderContext";
import type { Settings } from "../types/Settings";
import type { WidgetItem } from "../types/Widget";
import { resolveExecutable } from "../utils/executable-path";
import {
  execGitAsync,
  findWorkTreeRoot,
  type GitAnswer,
  isDefinitelyOutsideGitRepository,
  parseDiffShortStat,
} from "../utils/git";
import { withGitHardeningEnv } from "../utils/git-hardening";
import { memoryFromOs, parseVmStat } from "../utils/memory";
import { resolveRefresh } from "../widgets/shared/cached-command";
import type { BackgroundFacts } from "./background";
import type { ProgramRunner } from "./run-program";
import type { LocalFacts, SnapshotThread } from "./snapshot";
import { knownWidth } from "./width";

export interface Needs {
  readonly pr: boolean;
  readonly json: boolean;
  readonly memory: boolean;
  readonly width: boolean;
}

export function needsOf(settings: Settings): Needs {
  const types = new Set(settings.lines.flat().map((item) => item.type));
  return {
    pr: types.has("git-review"),
    json: types.has("custom-command"),
    memory: types.has("free-memory"),
    width: types.has("terminal-width") || settings.flexMode !== "full",
  };
}

export interface FactDeps {
  readonly background: BackgroundFacts;
  readonly run: ProgramRunner;
  readonly env: NodeJS.ProcessEnv;
  readonly hostname: string;
  readonly now: () => number;
  readonly platform: NodeJS.Platform;
}

export interface ReadRequest {
  readonly snapshot: unknown;
  readonly thread: SnapshotThread;
  readonly needs: Needs;
  /** Differs whenever anything in the snapshot does. */
  readonly revision: string;
}

export interface ReadFacts {
  readonly source: BackgroundSource;
  readonly local: LocalFacts;
  readonly memory: { readonly used: number; readonly total: number };
  /** Null when the layout does not need it, or it is not known yet. */
  readonly width: number | null;
}

type Changes = { additions: number; deletions: number };
type CommandAnswer = NonNullable<ReturnType<BackgroundSource["command"]>>;

const GIT_TTL_MS = 5_000;
const PR_TTL_MS = 60_000;
const MEMORY_TTL_MS = 10_000;
const COMMAND_TTL_MS = 60_000;
const COMMAND_TIMEOUT_MS = 10_000;
// Longer than the command's own limit, so that its "timed out" result is stored.
const COMMAND_FACT_TIMEOUT_MS = 12_000;
const MAX_THREADS = 200;
const NO_PULL_REQUEST = "no pull requests found";
const BRANCH_REF_PREFIX = "refs/heads/";
const SYMBOLIC_REF = ["symbolic-ref", "HEAD"];
const USUAL_DEFAULT_BRANCHES = [
  "refs/remotes/origin/main",
  "refs/remotes/origin/master",
  "refs/heads/main",
  "refs/heads/master",
];

/** The thread's folder. A relative one would be looked up from the provider's own folder. */
const folderOf = (cwd: string | undefined): string | undefined => (cwd && isAbsolute(cwd) ? cwd : undefined);

const repositoryFolder = (cwd: string | undefined): string | undefined => {
  const folder = folderOf(cwd);
  return folder && !isDefinitelyOutsideGitRepository(folder) ? folder : undefined;
};

export class FactReader {
  private readonly deps: FactDeps;
  // In order of use, least recent first
  private readonly firstSeen = new Map<string, string>();

  constructor(deps: FactDeps) {
    this.deps = deps;
  }

  /** One call for each footer read. */
  read(request: ReadRequest): ReadFacts {
    const source = this.source(request.thread.id, request.revision);
    return {
      source,
      local: this.local(request, source),
      memory: this.memory(request.needs),
      width: request.needs.width
        ? knownWidth(folderOf(request.thread.cwd), this.deps)
        : null,
    };
  }

  /** A new one for each read: within it, a repeated question gets the same answer. */
  private source(threadId: string, revision: string): BackgroundSource {
    const answers = new Map<string, unknown>();
    const once = <T>(question: readonly unknown[], ask: () => T): T => {
      const key = JSON.stringify(question);
      if (!answers.has(key)) answers.set(key, ask());
      return answers.get(key) as T;
    };
    return {
      git: (args, cwd, encoding) =>
        once(["git", cwd, encoding, args], () => this.git(args, cwd, encoding, revision)),
      changes: (cwd) => once(["changes", cwd], () => this.changes(cwd, revision)),
      command: (item, input, cwd) =>
        once(["command", cwd, item.commandPath], () =>
          this.command(item, input, cwd, threadId, revision)
        ),
    };
  }

  private local({ thread, needs, revision }: ReadRequest, source: BackgroundSource): LocalFacts {
    const cwd = folderOf(thread.cwd);
    const projectRoot = cwd && findWorkTreeRoot(cwd);
    const ref = needs.pr || needs.json ? source.git(SYMBOLIC_REF, cwd, "utf8") : undefined;
    const branch = ref?.startsWith(BRANCH_REF_PREFIX) ? ref.slice(BRANCH_REF_PREFIX.length) : undefined;
    const pr = branch ? this.pullRequest(cwd!, branch) : undefined;
    const changes = needs.json ? this.committedChanges(cwd, revision) : undefined;
    return {
      hostname: this.deps.hostname,
      startedAt: this.startedAt(thread.id),
      ...(projectRoot ? { projectRoot } : {}),
      ...(needs.json && branch ? { branch } : {}),
      ...(pr ? { pr } : {}),
      ...(changes ? { changes } : {}),
    };
  }

  private memory(needs: Needs): { used: number; total: number } {
    const fromOs = () => memoryFromOs({ totalmem, freemem });
    if (!needs.memory || this.deps.platform !== "darwin") return fromOs();
    const known = this.deps.background.get("memory", {
      ttlMs: MEMORY_TTL_MS,
      run: async (signal) => {
        const result = await this.deps.run({ file: "vm_stat", args: [], signal });
        const used = result.status === 0 ? parseVmStat(result.stdout) : null;
        if (used === null) throw new Error("vm_stat gave no answer");
        const total = totalmem();
        return { used: Math.min(total, used), total };
      },
    });
    return known ?? fromOs();
  }

  private startedAt(id: string): string {
    const seen = this.firstSeen.get(id) ?? new Date(this.deps.now()).toISOString();
    this.firstSeen.delete(id);
    this.firstSeen.set(id, seen);
    if (this.firstSeen.size > MAX_THREADS) {
      this.firstSeen.delete(this.firstSeen.keys().next().value!);
    }
    return seen;
  }

  private runGit(
    args: readonly string[],
    cwd: string,
    signal: AbortSignal,
    encoding: "utf8" | "latin1" = "utf8"
  ): Promise<GitAnswer> {
    return execGitAsync(args, cwd, encoding, this.deps.run, signal);
  }

  // A fact that throws keeps its last value and is retried more slowly.

  /** What a command that should succeed printed. */
  private async gitOutput(args: readonly string[], cwd: string, signal: AbortSignal): Promise<string> {
    const answer = await this.runGit(args, cwd, signal);
    if (answer.status !== "ok") throw new Error(`git ${args[0]} gave no answer`);
    return answer.output ?? "";
  }

  /** For a lookup that exits with 1 when there is nothing to find: null then. */
  private async gitLookup(args: readonly string[], cwd: string, signal: AbortSignal): Promise<string | null> {
    const answer = await this.runGit(args, cwd, signal);
    if (answer.status === "ok") return answer.output;
    if (answer.status === "failed" && answer.exitCode === 1) return null;
    throw new Error(`git ${args[0]} gave no answer`);
  }

  private git(
    args: readonly string[],
    cwd: string | undefined,
    encoding: "utf8" | "latin1",
    revision: string
  ): string | null | undefined {
    const folder = repositoryFolder(cwd);
    if (!folder) return null;
    return this.deps.background.get(JSON.stringify(["git", folder, encoding, args]), {
      ttlMs: GIT_TTL_MS,
      revision,
      run: async (signal) => {
        const answer = await this.runGit(args, folder, signal, encoding);
        if (answer.status === "ok") return answer.output;
        // The widgets' questions exit non-zero to say no, as on a detached HEAD.
        if (answer.status === "failed" && answer.exitCode !== null) return null;
        throw new Error(`git ${args[0]} gave no answer`);
      },
    });
  }

  private changes(cwd: string | undefined, revision: string): Changes | null | undefined {
    const folder = repositoryFolder(cwd);
    if (!folder) return null;
    return this.deps.background.get(JSON.stringify(["changes", folder]), {
      ttlMs: GIT_TTL_MS,
      revision,
      run: async (signal) => {
        const unstaged = parseDiffShortStat(await this.gitOutput(["diff", "--shortstat"], folder, signal));
        const staged = parseDiffShortStat(
          await this.gitOutput(["diff", "--cached", "--shortstat"], folder, signal)
        );
        return {
          additions: unstaged.additions + staged.additions,
          deletions: unstaged.deletions + staged.deletions,
        };
      },
    });
  }

  /** What is committed since the branch left the default branch, as Codex counts it. */
  private committedChanges(cwd: string | undefined, revision: string): Changes | null | undefined {
    const folder = repositoryFolder(cwd);
    if (!folder) return null;
    return this.deps.background.get(JSON.stringify(["committed", folder]), {
      ttlMs: GIT_TTL_MS,
      revision,
      run: async (signal) => {
        const base = await this.mergeBase(folder, signal);
        if (!base) return null;
        return parseDiffShortStat(await this.gitOutput(["diff", "--shortstat", base, "HEAD"], folder, signal));
      },
    });
  }

  private async mergeBase(folder: string, signal: AbortSignal): Promise<string | null> {
    const lookup = (args: readonly string[]) => this.gitLookup(args, folder, signal);
    // Without a commit there is nothing to compare.
    if (!(await lookup(["rev-parse", "--verify", "--quiet", "HEAD"]))) return null;
    const originHead = await lookup(["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]);
    for (const ref of [...(originHead ? [originHead] : []), ...USUAL_DEFAULT_BRANCHES]) {
      if (await lookup(["rev-parse", "--verify", "--quiet", ref])) {
        return lookup(["merge-base", "HEAD", ref]);
      }
    }
    return null;
  }

  private pullRequest(cwd: string, branch: string): number | null | undefined {
    return this.deps.background.get(JSON.stringify(["gh", cwd, branch]), {
      ttlMs: PR_TTL_MS,
      run: (signal) => this.openPullRequest(cwd, branch, signal),
    });
  }

  private async openPullRequest(cwd: string, branch: string, signal: AbortSignal): Promise<number | null> {
    const result = await this.deps.run({
      file: resolveExecutable("gh"),
      args: ["pr", "view", "--json", "number,state", "--", branch],
      cwd,
      env: {
        ...withGitHardeningEnv(this.deps.env),
        GH_PROMPT_DISABLED: "1",
        GH_NO_UPDATE_NOTIFIER: "1",
        GIT_TERMINAL_PROMPT: "0",
      },
      signal,
      // Only to tell "there is none" from every other failure; never kept.
      stderr: true,
    });
    if (result.status === 1 && result.stderr?.includes(NO_PULL_REQUEST)) return null;
    if (result.status !== 0) throw new Error("gh gave no answer");
    const { number, state } = JSON.parse(result.stdout) as { number?: unknown; state?: unknown };
    return state === "OPEN" && typeof number === "number" ? number : null;
  }

  private command(
    item: WidgetItem,
    input: string,
    cwd: string | undefined,
    threadId: string,
    revision: string
  ): CommandAnswer | undefined {
    const command = item.commandPath;
    const folder = folderOf(cwd);
    if (!command || folder === undefined) return undefined;
    const ownRefresh = item.refreshMs !== undefined;
    // The thread too: the input is one conversation's data, and so is what comes of it.
    return this.deps.background.get(JSON.stringify(["command", threadId, folder, command]), {
      ttlMs: ownRefresh ? resolveRefresh(item) : COMMAND_TTL_MS,
      ...(ownRefresh ? {} : { revision }),
      timeoutMs: COMMAND_FACT_TIMEOUT_MS,
      run: (signal) => this.runCommand(command, input, folder, signal),
    });
  }

  private async runCommand(
    command: string,
    input: string,
    cwd: string,
    signal: AbortSignal
  ): Promise<CommandAnswer> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, COMMAND_TIMEOUT_MS);
    signal.addEventListener("abort", () => controller.abort(), { once: true });
    try {
      const result = await this.deps.run({
        file: command,
        args: [],
        shell: true,
        cwd,
        input,
        env: this.deps.env,
        signal: controller.signal,
      });
      return { ...result, timedOut };
    } finally {
      clearTimeout(timer);
    }
  }
}
