import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import type { ProgramRunner } from '../native/run-program';
import type { RenderContext } from '../types/RenderContext';
import { resolveExecutable } from './executable-path';
import {
  GIT_HARDENING_ARGS,
  FILTER_CONFIG_PATTERN,
  GIT_HARDENING_ENV,
  getFilterOverrideArgs,
  parseFilterConfig,
} from './git-hardening';

export interface GitChangeCounts {
  readonly additions: number;
  readonly deletions: number;
  readonly insertions?: number;
}

export interface GitFileStatusCounts {
  staged: number;
  unstaged: number;
  untracked: number;
}

export type GitRunner = (args: string[], cwd: string) => string;

interface GitRepoMetadata {
  cachePath: string;
  headMtimeMs: number | null;
  indexMtimeMs: number | null;
}

interface GitCacheEntry {
  output: string | null;
  createdAt: number;
  headMtimeMs: number | null;
  indexMtimeMs: number | null;
}

interface PersistentGitCache {
  version: 1;
  cwd: string | null;
  entries: Record<string, GitCacheEntry>;
}

export const DEFAULT_GIT_CACHE_TTL_SECONDS = 5;
const GIT_CACHE_SCHEMA_VERSION = 1 as const;

export const GIT_EXEC_TIMEOUT = 5_000;
const GIT_COMMAND_TIMEOUT_MS = GIT_EXEC_TIMEOUT;

const gitCommandCache = new Map<string, GitCacheEntry>();

const WORK_TREE_COMMAND_ARGS = new Map<string, string[]>([
  ['status', ['--ignore-submodules=dirty']],
  ['diff', ['--no-ext-diff', '--no-textconv', '--ignore-submodules=dirty']],
]);

const GIT_CONFIG_NO_MATCH_STATUS = 1;
// Git itself says which filters apply where it is run. It finds its config in too
// many ways (.git files, commondir, symlinks, includes) to work that out here.
const FILTER_LOOKUP_ARGS = [
  ...GIT_HARDENING_ARGS, 'config', '--includes', '--show-scope', '-z', '--get-regexp', FILTER_CONFIG_PATTERN,
];
// In any other locale the pattern silently passes over a name whose bytes are not
// text there, which Git would still run.
const FILTER_LOOKUP_LOCALE = { LC_ALL: 'C' };

function getCacheDir(): string {
  const base = process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');
  return path.join(base, 'cxstatusline');
}

function getCachePath(gitDir: string, cwd: string): string {
  const repoHash = createHash('sha256')
    .update(`${gitDir}\0${cwd}`)
    .digest('hex')
    .slice(0, 16);

  return path.join(getCacheDir(), 'git-cache', `git-${repoHash}.json`);
}

function getMtimeMs(filePath: string): number | null {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return null;
  }
}

function normalizeDirectory(candidate: string): string | null {
  try {
    const resolved = path.resolve(candidate);
    const stats = fs.statSync(resolved);
    return stats.isDirectory() ? resolved : path.dirname(resolved);
  } catch {
    return null;
  }
}

function readGitDirFile(gitFilePath: string): string | null {
  try {
    const content = fs.readFileSync(gitFilePath, 'utf-8').trim();
    const match = /^gitdir:\s*(\S.*)$/i.exec(content);
    if (!match?.[1]) {
      return null;
    }

    return path.resolve(path.dirname(gitFilePath), match[1]);
  } catch {
    return null;
  }
}

function discoverGitDir(startDir: string): string | null {
  let current = startDir;

  for (;;) {
    const gitPath = path.join(current, '.git');

    try {
      const stats = fs.statSync(gitPath);
      if (stats.isDirectory()) {
        return gitPath;
      }
      if (stats.isFile()) {
        return readGitDirFile(gitPath);
      }
    } catch {
      // Keep walking up.
    }

    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

export function findWorkTreeRoot(startDir: string): string | null {
  let current = startDir;

  for (;;) {
    if (fs.existsSync(path.join(current, '.git'))) {
      return current;
    }

    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

/** The environment of every Git started here. */
function gitEnv(): NodeJS.ProcessEnv {
  return { ...process.env, GIT_OPTIONAL_LOCKS: '0', ...GIT_HARDENING_ENV };
}

function gitExecOptions(cwd: string | undefined) {
  return {
    encoding: 'utf8' as const,
    stdio: ['pipe', 'pipe', 'ignore'] as ['pipe', 'pipe', 'ignore'],
    env: gitEnv(),
    timeout: GIT_COMMAND_TIMEOUT_MS,
    windowsHide: true,
    ...(cwd ? { cwd } : {}),
  };
}

// Never cached: the repository can gain a filter between two commands. null when
// Git could not say, or a filter could not be turned off.
function getRepositoryFilterOverrideArgs(cwd: string | undefined): string[] | null {
  let output: string;
  try {
    output = execFileSync(resolveExecutable('git'), FILTER_LOOKUP_ARGS, {
      ...gitExecOptions(cwd),
      env: { ...gitEnv(), ...FILTER_LOOKUP_LOCALE },
    });
  } catch (error) {
    return (error as { status?: unknown }).status === GIT_CONFIG_NO_MATCH_STATUS ? [] : null;
  }
  return getFilterOverrideArgs(parseFilterConfig(output));
}

export function execGit(args: string[], cwd: string | undefined, encoding: 'utf8' | 'latin1' = 'utf8'): string {
  const [subcommand = '', ...rest] = args;
  const workTreeArgs = WORK_TREE_COMMAND_ARGS.get(subcommand);
  const filterArgs = workTreeArgs ? getRepositoryFilterOverrideArgs(cwd) : [];
  if (filterArgs === null) {
    throw new Error("The repository's filter drivers could not be turned off");
  }

  return execFileSync(
    resolveExecutable('git'),
    [...GIT_HARDENING_ARGS, ...filterArgs, subcommand, ...(workTreeArgs ?? []), ...rest],
    { ...gitExecOptions(cwd), encoding }
  );
}

function runGitProgram(
  args: readonly string[],
  cwd: string | undefined,
  encoding: 'utf8' | 'latin1',
  run: ProgramRunner,
  signal: AbortSignal,
  env: NodeJS.ProcessEnv = gitEnv()
) {
  return run({
    file: resolveExecutable('git'),
    args,
    env,
    encoding,
    signal,
    ...(cwd ? { cwd } : {}),
  });
}

async function readFilterOverrideArgsAsync(
  cwd: string | undefined,
  run: ProgramRunner,
  signal: AbortSignal
): Promise<string[] | 'failed' | 'refused'> {
  const env = { ...gitEnv(), ...FILTER_LOOKUP_LOCALE };
  const result = await runGitProgram(FILTER_LOOKUP_ARGS, cwd, 'utf8', run, signal, env);
  if (result.status === GIT_CONFIG_NO_MATCH_STATUS && !result.errorCode) {
    return [];
  }
  if (result.status !== 0 || result.errorCode) {
    return 'failed';
  }
  return getFilterOverrideArgs(parseFilterConfig(result.stdout)) ?? 'refused';
}

export type GitAnswer =
  /** `output` is null when Git printed nothing. */
  | { readonly status: 'ok'; readonly output: string | null }
  /** `exitCode` is null when Git did not run to its end. */
  | { readonly status: 'failed'; readonly exitCode: number | null }
  /** Not run: it could have started a filter program. */
  | { readonly status: 'refused' };

/** execGit for the background: it never throws, and says why there is no output. */
export async function execGitAsync(
  args: readonly string[],
  cwd: string | undefined,
  encoding: 'utf8' | 'latin1',
  run: ProgramRunner,
  signal: AbortSignal
): Promise<GitAnswer> {
  const [subcommand = '', ...rest] = args;
  const workTreeArgs = WORK_TREE_COMMAND_ARGS.get(subcommand);
  const filterArgs = workTreeArgs ? await readFilterOverrideArgsAsync(cwd, run, signal) : [];
  if (filterArgs === 'refused') {
    return { status: 'refused' };
  }
  if (filterArgs === 'failed') {
    return { status: 'failed', exitCode: null };
  }

  const result = await runGitProgram(
    [...GIT_HARDENING_ARGS, ...filterArgs, subcommand, ...(workTreeArgs ?? []), ...rest], cwd, encoding, run, signal
  );
  if (result.status !== 0 || result.errorCode) {
    return { status: 'failed', exitCode: result.errorCode ? null : result.status };
  }
  const output = encoding === 'utf8' ? result.stdout.trimEnd() : result.stdout;
  return { status: 'ok', output: output.length > 0 ? output : null };
}

function getGitRepoMetadata(cwd: string | undefined): GitRepoMetadata | null {
  if (!cwd) {
    return null;
  }

  const startDir = normalizeDirectory(cwd);
  if (!startDir) {
    return null;
  }

  const gitDir = discoverGitDir(startDir);
  if (!gitDir) {
    return null;
  }

  return {
    cachePath: getCachePath(gitDir, cwd),
    headMtimeMs: getMtimeMs(path.join(gitDir, 'HEAD')),
    indexMtimeMs: getMtimeMs(path.join(gitDir, 'index')),
  };
}

export function isDefinitelyOutsideGitRepository(cwd: string): boolean {
  if (
    process.env.GIT_DIR !== undefined
    || process.env.GIT_WORK_TREE !== undefined
    || process.env.GIT_COMMON_DIR !== undefined
  ) {
    return false;
  }

  let current: string;
  try {
    current = fs.realpathSync(cwd);
    if (!fs.statSync(current).isDirectory()) {
      return false;
    }
  } catch {
    return false;
  }

  for (;;) {
    for (const marker of ['.git', 'HEAD']) {
      try {
        fs.lstatSync(path.join(current, marker));
        return false;
      } catch {
        // Not present; keep looking.
      }
    }

    const parent = path.dirname(current);
    if (parent === current) {
      return true;
    }
    current = parent;
  }
}

function getGitCacheTtlMs(context: RenderContext): number {
  const ttlSeconds = context.gitCacheTtlSeconds;
  if (typeof ttlSeconds !== 'number' || !Number.isFinite(ttlSeconds)) {
    return DEFAULT_GIT_CACHE_TTL_SECONDS * 1000;
  }

  return Math.min(60, Math.max(0, ttlSeconds)) * 1000;
}

function isCacheEntry(value: unknown): value is GitCacheEntry {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const entry = value as Record<string, unknown>;
  return (
    (typeof entry.output === 'string' || entry.output === null)
    && typeof entry.createdAt === 'number'
    && (typeof entry.headMtimeMs === 'number' || entry.headMtimeMs === null)
    && (typeof entry.indexMtimeMs === 'number' || entry.indexMtimeMs === null)
  );
}

function isCacheEntryFresh(
  entry: GitCacheEntry,
  metadata: GitRepoMetadata | null,
  ttlMs: number,
  now: number
): boolean {
  if (metadata) {
    if (entry.headMtimeMs !== metadata.headMtimeMs || entry.indexMtimeMs !== metadata.indexMtimeMs) {
      return false;
    }
  }

  return ttlMs === 0 || now - entry.createdAt <= ttlMs;
}

function readPersistentCache(cachePath: string): PersistentGitCache | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf-8')) as unknown;
    if (typeof parsed !== 'object' || parsed === null) {
      return null;
    }

    const data = parsed as { version?: unknown; cwd?: unknown; entries?: unknown };
    if (
      data.version !== GIT_CACHE_SCHEMA_VERSION
      || (typeof data.cwd !== 'string' && data.cwd !== null)
      || typeof data.entries !== 'object'
      || data.entries === null
    ) {
      return null;
    }

    const entries: Record<string, GitCacheEntry> = {};
    for (const [key, value] of Object.entries(data.entries)) {
      if (isCacheEntry(value)) {
        entries[key] = value;
      }
    }

    return {
      version: GIT_CACHE_SCHEMA_VERSION,
      cwd: data.cwd,
      entries,
    };
  } catch {
    return null;
  }
}

function writePersistentCache(cachePath: string, cache: PersistentGitCache): void {
  const tempPath = `${cachePath}.tmp`;
  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    fs.writeFileSync(tempPath, JSON.stringify(cache), 'utf-8');
    fs.renameSync(tempPath, cachePath);
  } catch {
    try {
      fs.unlinkSync(tempPath);
    } catch {
      // Best-effort cleanup
    }
  }
}

function readPersistentCacheEntry(
  metadata: GitRepoMetadata | null,
  cacheKey: string,
  cwd: string | undefined,
  ttlMs: number,
  now: number
): GitCacheEntry | null {
  if (!metadata) {
    return null;
  }

  const cache = readPersistentCache(metadata.cachePath);
  if (cache?.cwd !== (cwd ?? null)) {
    return null;
  }

  const entry = cache.entries[cacheKey];
  if (!entry || !isCacheEntryFresh(entry, metadata, ttlMs, now)) {
    return null;
  }

  return entry;
}

function writePersistentCacheEntry(
  metadata: GitRepoMetadata | null,
  cacheKey: string,
  cwd: string | undefined,
  entry: GitCacheEntry
): void {
  if (!metadata) {
    return;
  }

  const cacheCwd = cwd ?? null;
  const existingCache = readPersistentCache(metadata.cachePath);
  const cache: PersistentGitCache = existingCache?.cwd === cacheCwd
    ? existingCache
    : {
        version: GIT_CACHE_SCHEMA_VERSION,
        cwd: cacheCwd,
        entries: {},
      };

  cache.entries[cacheKey] = entry;
  writePersistentCache(metadata.cachePath, cache);
}

function createCacheEntry(output: string | null, metadata: GitRepoMetadata | null, now: number): GitCacheEntry {
  return {
    output,
    createdAt: now,
    headMtimeMs: metadata?.headMtimeMs ?? null,
    indexMtimeMs: metadata?.indexMtimeMs ?? null,
  };
}

export function resolveGitCwd(context: RenderContext): string | undefined {
  const candidates = [
    (context.data as any)?.cwd,
    context.data?.session?.cwd,
    context.data?.session?.project_root,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate;
    }
  }

  return undefined;
}

export function runGit(command: string, context: RenderContext): string | null {
  const args = command.trim().split(/\s+/).filter(Boolean);
  return runGitArgs(args, context, command);
}

export function runGitArgs(args: string[], context: RenderContext, cacheCommand?: string): string | null {
  return runGitArgsEncoded(args, context, cacheCommand, 'utf8');
}

export function runGitArgsEncoded(
  args: string[],
  context: RenderContext,
  cacheCommand: string | undefined,
  encoding: 'utf8' | 'latin1'
): string | null {
  const cwd = resolveGitCwd(context);
  if (context.background) {
    return context.background.git(args, cwd, encoding) ?? null;
  }

  const commandToken = cacheCommand ?? args.join('\0');
  const cacheToken = encoding === 'utf8' ? commandToken : `${encoding}\0${commandToken}`;
  const memoryCacheKey = `${cacheToken}|${cwd ?? ''}`;
  const persistentCacheKey = cacheToken;
  const metadata = getGitRepoMetadata(cwd);
  if (!metadata && cwd && isDefinitelyOutsideGitRepository(cwd)) {
    return null;
  }

  const ttlMs = getGitCacheTtlMs(context);
  const now = Date.now();

  const memoryEntry = gitCommandCache.get(memoryCacheKey);
  if (memoryEntry && isCacheEntryFresh(memoryEntry, metadata, ttlMs, now)) {
    return memoryEntry.output;
  }

  const persistentEntry = readPersistentCacheEntry(metadata, persistentCacheKey, cwd, ttlMs, now);
  if (persistentEntry) {
    gitCommandCache.set(memoryCacheKey, persistentEntry);
    return persistentEntry.output;
  }

  let result: string | null;
  try {
    const rawOutput = execGit(args, cwd, encoding);
    const output = encoding === 'utf8' ? rawOutput.trimEnd() : rawOutput;
    result = output.length > 0 ? output : null;
  } catch {
    result = null;
  }

  // Stamped after the run, so a command slower than the TTL still gets the full TTL.
  const entry = createCacheEntry(result, metadata, Date.now());
  gitCommandCache.set(memoryCacheKey, entry);
  writePersistentCacheEntry(metadata, persistentCacheKey, cwd, entry);
  return result;
}

export function clearGitCache(): void {
  gitCommandCache.clear();
}

export function isInsideGitWorkTree(context: RenderContext): boolean {
  return runGit('rev-parse --is-inside-work-tree', context) === 'true';
}

const BRANCH_REF_PREFIX = 'refs/heads/';

export function getGitBranch(context: RenderContext): string | null {
  const ref = runGit('symbolic-ref HEAD', context);
  return ref?.startsWith(BRANCH_REF_PREFIX) ? ref.slice(BRANCH_REF_PREFIX.length) : ref;
}

export function getGitShortSha(context: RenderContext): string | null {
  return runGit('rev-parse --short HEAD', context);
}

export function parseDiffShortStat(stat: string): GitChangeCounts {
  const insertMatch = /(\d+)\s+insertions?/.exec(stat);
  const deleteMatch = /(\d+)\s+deletions?/.exec(stat);

  return {
    additions: insertMatch?.[1] ? parseInt(insertMatch[1], 10) : 0,
    deletions: deleteMatch?.[1] ? parseInt(deleteMatch[1], 10) : 0,
  };
}

export function getGitChangeCounts(context: RenderContext): { insertions: number; deletions: number } {
  const unstagedStat = runGit('diff --shortstat', context) ?? '';
  const stagedStat = runGit('diff --cached --shortstat', context) ?? '';
  const unstagedCounts = parseDiffShortStat(unstagedStat);
  const stagedCounts = parseDiffShortStat(stagedStat);

  return {
    insertions: unstagedCounts.additions + stagedCounts.additions,
    deletions: unstagedCounts.deletions + stagedCounts.deletions,
  };
}

export const defaultGitRunner: GitRunner = (args: string[], cwd: string): string => {
  const gitExecutable = resolveExecutable('git');
  const filterArgs = WORK_TREE_COMMAND_ARGS.has(args[0] ?? '') ? getRepositoryFilterOverrideArgs(cwd) : [];
  if (filterArgs === null) {
    throw new Error("The repository's filter drivers could not be turned off");
  }
  const result = spawnSync(gitExecutable, [...GIT_HARDENING_ARGS, ...filterArgs, ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: GIT_EXEC_TIMEOUT,
    env: gitEnv(),
    windowsHide: true,
  });

  if (result.error || result.status !== 0) {
    throw result.error ?? new Error(`git exited with status ${result.status}`);
  }

  return result.stdout ?? '';
};

export function getGitDiffChanges(cwd?: string, runner: GitRunner = defaultGitRunner): GitChangeCounts | null {
  if (!cwd) return null;
  if (isDefinitelyOutsideGitRepository(cwd)) return null;

  try {
    const unstaged = runner(['diff', '--no-ext-diff', '--no-textconv', '--ignore-submodules=dirty', '--shortstat'], cwd);
    const staged = runner(['diff', '--cached', '--no-ext-diff', '--no-textconv', '--ignore-submodules=dirty', '--shortstat'], cwd);

    const unstagedCounts = parseDiffShortStat(unstaged);
    const stagedCounts = parseDiffShortStat(staged);

    return {
      additions: unstagedCounts.additions + stagedCounts.additions,
      deletions: unstagedCounts.deletions + stagedCounts.deletions,
    };
  } catch {
    return null;
  }
}
