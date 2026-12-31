/** A throwaway home with a Git project in it, so a run touches nothing of the developer's own. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface Home {
  readonly root: string;
  readonly codexHome: string;
  /** A Git repository with one commit on `main`. Codex runs here and trusts it. */
  readonly project: string;
  /** Everything a program in this home inherits. Only tool locations and Windows system paths come from the caller. */
  readonly env: Readonly<Record<string, string>>;
  remove(): Promise<void>;
}

/** `short` puts the home directly under `/tmp`: the system temporary folder of macOS is too long for a socket. */
export function createHome(options: { readonly short?: boolean } = {}): Home {
  const windows = process.platform === "win32";
  const root = realpathSync(mkdtempSync(join(options.short && !windows ? "/tmp" : tmpdir(), windows ? "cxh space-" : "cxh-")));
  const removeFolder = () => rmSync(root, { recursive: true, force: true });
  const remove = async () => windows ? removeWindowsHome(removeFolder) : removeFolder();
  try {
    return { ...populate(root), remove };
  } catch (error) {
    removeFolder();
    throw error;
  }
}

// Windows can hold a directory briefly after the job exits. Bun 1.4.0 parses
// rmSync's maxRetries but returns the first recursive deletion error.
export async function removeWindowsHome(remove: () => void, sleep: (ms: number) => Promise<void> = Bun.sleep) {
  for (let attempt = 0; ; attempt++) {
    try {
      return remove();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (attempt >= 5 || (code !== "EBUSY" && code !== "EPERM" && code !== "ENOTEMPTY")) throw error;
      await sleep(100 * (attempt + 1));
    }
  }
}

/** Keep Windows tools, profile lookups and caches inside the disposable home. */
export function windowsProfile(root: string): Record<string, string> {
  if (process.platform !== "win32") return {};
  const profile = {
    USERPROFILE: root, APPDATA: join(root, "AppData", "Roaming"), LOCALAPPDATA: join(root, "AppData", "Local"),
    TMP: join(root, "tmp"), TEMP: join(root, "tmp"),
    SystemRoot: process.env.SystemRoot!, ComSpec: process.env.ComSpec!, PATHEXT: process.env.PATHEXT!,
  };
  for (const path of [profile.APPDATA, profile.LOCALAPPDATA, profile.TEMP]) mkdirSync(path, { recursive: true });
  return profile;
}

function populate(root: string): Omit<Home, "remove"> {
  const codexHome = join(root, ".codex");
  const project = join(root, "project");
  const env = {
    ...windowsProfile(root),
    HOME: root,
    CODEX_HOME: codexHome,
    XDG_CONFIG_HOME: join(root, ".config"),
    XDG_CACHE_HOME: join(root, ".cache"),
    XDG_STATE_HOME: join(root, ".local", "state"),
    XDG_DATA_HOME: join(root, ".local", "share"),
    XDG_RUNTIME_DIR: join(root, "run"),
    // Codex warns when its home is inside the temporary folder, so it gets one of its own.
    TMPDIR: join(root, "tmp"),
    PATH: process.env.PATH!,
    TERM: "xterm-256color",
    COLORTERM: "truecolor",
    LANG: "en_US.UTF-8",
    SHELL: process.platform === "win32" ? process.env.ComSpec! : "/bin/sh",
    USER: "harness",
  };
  for (const dir of [codexHome, project, env.TMPDIR]) mkdirSync(dir, { recursive: true });
  mkdirSync(env.XDG_RUNTIME_DIR, { mode: 0o700 });
  initRepository(project, env);
  return { root, codexHome, project, env };
}

function initRepository(cwd: string, env: Readonly<Record<string, string>>): void {
  const identity = ["-c", "user.name=harness", "-c", "user.email=harness@example.invalid"];
  for (const args of [["init", "-q", "-b", "main"], [...identity, "commit", "-q", "--allow-empty", "-m", "initial"]]) {
    const { exitCode, stderr } = Bun.spawnSync(["git", ...args], { cwd, env: { ...env, GIT_CONFIG_NOSYSTEM: "1" } });
    if (exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${stderr.toString()}`);
  }
}
