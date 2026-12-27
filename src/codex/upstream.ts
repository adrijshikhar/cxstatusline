import { accessSync, constants, lstatSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { Env, Runner } from "../env";
import type { Paths } from "../paths";
import { parseCodexVersionOutput, type SemVer } from "../version";

function isExecutable(p: string): boolean {
  try {
    accessSync(p, constants.X_OK);
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

function isManaged(p: string, paths: Paths, isOurWrapper: (p: string) => boolean): boolean {
  if (resolve(p) === resolve(paths.patchedBin) || isOurWrapper(p)) return true;
  try { return realpathSync(p) === realpathSync(paths.patchedBin); } catch { return false; }
}

/** What sits at the launcher path, if it is not ours: a link to stock Codex, or the program itself. */
function launcherCodex(paths: Paths, isOurWrapper: (p: string) => boolean): string | null {
  let st;
  try {
    st = lstatSync(paths.wrapperPath);
  } catch {
    return null;
  }
  if (st.isSymbolicLink()) {
    const raw = readlinkSync(paths.wrapperPath);
    const target = isAbsolute(raw) ? raw : resolve(dirname(paths.wrapperPath), raw);
    // The target, not the link: a link to our own launcher is still us.
    return isManaged(target, paths, isOurWrapper) ? null : target;
  }
  return isOurWrapper(paths.wrapperPath) ? null : paths.wrapperPath;
}

function walkPath(paths: Paths, env: Env, isOurWrapper: (p: string) => boolean): string | null {
  for (const dir of (env.PATH ?? "").split(":").filter(Boolean)) {
    // The launcher path is looked at by itself, before PATH.
    if (resolve(dir) === resolve(paths.binDir)) continue;
    const candidate = join(dir, "codex");
    if (isExecutable(candidate) && !isManaged(candidate, paths, isOurWrapper)) return candidate;
  }
  return null;
}

/**
 * The stock Codex of this user, never our own launcher or what it starts; null when there is none.
 * A launcher path that cannot be run does not hide a working Codex on PATH, and is still the answer
 * when PATH has none, so that the message names it.
 */
export function resolveUpstream(paths: Paths, env: Env, isOurWrapper: (p: string) => boolean): string | null {
  const launcher = launcherCodex(paths, isOurWrapper);
  if (launcher) return isExecutable(launcher) ? launcher : walkPath(paths, env, isOurWrapper) ?? launcher;
  return walkPath(paths, env, isOurWrapper);
}

export function readUpstreamVersion(bin: string, run: Runner): SemVer | null {
  const r = run(bin, ["--version"]);
  if (r.status !== 0) return null;
  return parseCodexVersionOutput(r.stdout);
}
