import { createHash } from "node:crypto";
import { readlinkSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { Env } from "./env";

/** Every on-disk location cxstatusline reads or writes. Nothing else may hardcode a path. */
export interface Paths {
  readonly home: string;
  readonly configDir: string;
  readonly settingsFile: string;
  readonly stateDir: string;
  /** What `install` has to remember: the provider selected before ours. One file per Codex home. */
  readonly nativeStateFile: string;
  /** Where 0.27.0 kept that, one file for all Codex homes. Read and removed, never written. */
  readonly sharedStateFile: string;
  readonly libexecDir: string;
  /** One immutable directory per installed pair. Never reused, never rewritten. */
  readonly generationsDir: string;
  /** The symlink that decides which generation a fresh `codex` runs. Renamed, never edited. */
  readonly currentGeneration: string;
  /** Legacy flat layout, kept so `revert` can still clean up installs made before generations. */
  readonly patchedBin: string;
  readonly binDir: string;
  readonly wrapperPath: string;
  readonly codexHome: string;
  readonly hooksFile: string;
  readonly commandCacheDir: string;
}

/** Through symlinks, also for a file or folder that is not there yet: the name stays the same once it is. */
export function realFile(file: string): string {
  try { return realpathSync(file); } catch { /* not there, or a link to nowhere */ }
  try { return realFile(resolve(dirname(file), readlinkSync(file))); } catch { /* not a link */ }
  const parent = dirname(file);
  return parent === file ? file : join(realFile(parent), basename(file));
}

export function resolvePaths(env: Env): Paths {
  const home = env.HOME;
  if (!home) throw new Error("HOME is not set; cannot resolve cxstatusline paths");
  const cacheBase = env.XDG_CACHE_HOME ?? join(home, ".cache");
  const configDir = join(env.XDG_CONFIG_HOME ?? join(home, ".config"), "cxstatusline");
  const commandCacheDir = join(cacheBase, "cxstatusline", "commands");
  const stateDir = join(env.XDG_STATE_HOME ?? join(home, ".local", "state"), "cxstatusline");
  const libexecDir = join(home, ".local", "libexec", "cxstatusline");
  const binDir = join(home, ".local", "bin");
  const codexHome = env.CODEX_HOME ?? join(home, ".codex");
  return {
    home,
    configDir,
    commandCacheDir,
    settingsFile: join(configDir, "settings.json"),
    stateDir,
    // Homes can share the state folder; each still has its own answer. Worked out only when asked
    // for: the footer resolves paths too and never needs it.
    get nativeStateFile() {
      const homeId = createHash("sha256").update(realFile(resolve(codexHome))).digest("hex").slice(0, 12);
      return join(stateDir, `native-${homeId}.json`);
    },
    sharedStateFile: join(stateDir, "native.json"),
    libexecDir,
    // Deliberately siblings: `rename(2)` of the pointer is only atomic within one filesystem.
    generationsDir: join(libexecDir, "generations"),
    currentGeneration: join(libexecDir, "current"),
    patchedBin: join(libexecDir, "codex"),
    binDir,
    wrapperPath: join(binDir, "codex"),
    codexHome,
    hooksFile: join(codexHome, "hooks.json"),
  };
}

