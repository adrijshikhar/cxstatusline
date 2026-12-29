/**
 * Filters must be turned off wherever Git finds them, so it is Git that says which there are,
 * and the only ones kept are Git LFS and git-crypt exactly as those tools install them.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  appendFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { runProgram } from "../src/native/run-program";
import { execGit, execGitAsync, getGitDiffChanges, parseDiffShortStat } from "../src/utils/git";

const ISOLATED_KEYS = ["HOME", "XDG_CONFIG_HOME", "GIT_CONFIG_NOSYSTEM", "PATH"] as const;
let saved: Record<string, string | undefined> = {};
let root = "";
let repo = "";
let marker = "";

const gitIn = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, env: process.env, encoding: "utf8", stdio: "pipe" });
const git = (...args: string[]) => gitIn(repo, ...args);
// Hard links keep the paths Git sees intact while reusing the same executables on macOS.
const tools = mkdtempSync(join(tmpdir(), "cxstatusline-filter-tools-"));
afterAll(() => rmSync(tools, { recursive: true, force: true }));
const cleaner = join(tools, "cleaner");
const planted = join(tools, "planted");
writeFileSync(cleaner, `#!/bin/sh\n[ "$1" = clean ] && sed 's/changed/a/' || cat\n`, { mode: 0o555 });
writeFileSync(planted, '#!/bin/sh\ntouch "$HOME/ran"; cat\n', { mode: 0o555 });
const plantedProgram = (path: string) => {
  rmSync(path, { force: true }); // One case replaces the user's cleaner.
  linkSync(planted, path);
  return path;
};
const attributes = (dir: string, filter: string) =>
  writeFileSync(join(dir, ".gitattributes"), `f filter=${filter}\n`);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cxstatusline-filters-"));
  saved = Object.fromEntries(ISOLATED_KEYS.map((key) => [key, process.env[key]]));
  Object.assign(process.env, { HOME: root, XDG_CONFIG_HOME: join(root, ".config"), GIT_CONFIG_NOSYSTEM: "1" });
  repo = join(root, "repo");
  marker = join(root, "ran");
  mkdirSync(repo);
  git("init", "-q");
  writeFileSync(join(repo, "f"), "a\n");
  git("add", "f");
  git("-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-qm", "first");
  writeFileSync(join(repo, "f"), "changed\n");
});

afterEach(() => {
  for (const key of ISOLATED_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  rmSync(root, { recursive: true, force: true });
});

const SH_EXPANDS_BRACES = execFileSync("/bin/sh", ["-c", "echo {a,b}"], { encoding: "utf8" }).trim() === "a b";

/** Every way this code runs a diff. */
async function assertNeverRuns(cwd: string): Promise<void> {
  const signal = new AbortController().signal;
  const entries = {
    execGit: async () => execGit(["diff", "--shortstat"], cwd),
    execGitAsync: () => execGitAsync(["diff", "--shortstat"], cwd, "utf8", runProgram, signal),
    getGitDiffChanges: async () => getGitDiffChanges(cwd),
  };
  for (const [name, run] of Object.entries(entries)) {
    await run().catch(() => {});
    expect([name, existsSync(marker)]).toEqual([name, false]);
  }
}

function assertPlainGitRuns(cwd: string): void {
  try {
    gitIn(cwd, "diff", "--shortstat");
  } catch {
    // Only whether the program ran matters.
  }
  expect(existsSync(marker)).toBe(true);
}

const plantFilter = (configFile: string, name = "x") => {
  attributes(repo, name);
  appendFileSync(configFile, `[filter "${name}"]\n\tclean = touch ${marker}; cat\n`);
};

/** A repository kept inside another's .git, with its work tree elsewhere. */
function storedUnder(kind: "modules" | "worktrees"): string {
  const project = join(root, "project");
  mkdirSync(project);
  gitIn(project, "init", "-q");
  mkdirSync(join(project, ".git", kind));
  const store = join(project, ".git", kind, "x");
  plantFilter(join(repo, ".git", "config"));
  git("config", "core.worktree", repo);
  renameSync(join(repo, ".git"), store);
  return store;
}

const linkTo = (target: string) => {
  const link = join(root, "link");
  symlinkSync(target, link);
  return link;
};

/** Moves .git to `name` and points at it from a .git file that says exactly that. */
function separateGitDir(name: string): string {
  plantFilter(join(repo, ".git", "config"));
  renameSync(join(repo, ".git"), join(repo, name));
  writeFileSync(join(repo, ".git"), `gitdir: ${name}\n`);
  return repo;
}

/** Moves what is shared into `common`, reached by what .git/commondir says. */
function commonDir(common: string, spelled: string): void {
  const gitDir = join(repo, ".git");
  mkdirSync(join(gitDir, common), { recursive: true });
  for (const part of ["config", "objects", "refs"]) renameSync(join(gitDir, part), join(gitDir, common, part));
  plantFilter(join(gitDir, common, "config"));
  writeFileSync(join(gitDir, "commondir"), `${spelled}\n`);
}

describe.each([
  ["a repository under .git/modules", () => storedUnder("modules")],
  ["a repository under .git/worktrees", () => storedUnder("worktrees")],
  ["a symlink to a repository under .git/modules", () => linkTo(storedUnder("modules"))],
  ["gitdir with a leading space", () => separateGitDir(" store")],
  ["gitdir with a trailing space", () => separateGitDir("store ")],
  ["gitdir with a newline", () => separateGitDir("st\nore")],
  ["gitdir through a symlink and ..", () => {
    plantFilter(join(repo, ".git", "config"));
    mkdirSync(join(repo, "a", "b"), { recursive: true });
    renameSync(join(repo, ".git"), join(repo, "a", "store"));
    symlinkSync("a/b", join(repo, "link"));
    writeFileSync(join(repo, ".git"), "gitdir: link/../store\n");
    return repo;
  }],
  ["commondir with a trailing space", () => {
    commonDir("common ", "common ");
    return repo;
  }],
  ["commondir through a symlink and ..", () => {
    mkdirSync(join(repo, ".git", "a", "b"), { recursive: true });
    symlinkSync("a/b", join(repo, ".git", "link"));
    commonDir(join("a", "common"), "link/../common");
    return repo;
  }],
  ["a filter with no name", () => {
    plantFilter(join(repo, ".git", "config"), "");
    return repo;
  }],
  ["a filter whose name is not UTF-8", () => {
    const bytes = (before: string, after: string) =>
      Buffer.concat([Buffer.from(before), Buffer.from([0xff]), Buffer.from(after)]);
    writeFileSync(join(repo, ".gitattributes"), bytes("f filter=", "\n"));
    appendFileSync(join(repo, ".git", "config"), bytes('[filter "', `"]\n\tclean = touch ${marker}; cat\n`));
    return repo;
  }],
] as const)("%s", (_name, plant) => {
  it("runs no filter, though plain Git does", async () => {
    const cwd = plant();
    await assertNeverRuns(cwd);
    assertPlainGitRuns(cwd);
  });
});

/** A folder of the user's own on PATH, holding stand-ins for the tools. */
function installTools(): string {
  const bin = join(root, "usr-bin");
  mkdirSync(bin);
  // Each changes the text, so a filter that is skipped gives other counts.
  linkSync(cleaner, join(bin, "git-crypt"));
  linkSync(cleaner, join(bin, "git-lfs"));
  process.env.PATH = `${bin}${delimiter}${process.env.PATH ?? ""}`;
  return bin;
}

describe("tools installed by the user", () => {
  it.each([
    ["git-crypt as a bare word", "git-crypt", () => "git-crypt clean"],
    ["git-crypt by its path", "git-crypt", (bin: string) => `"${join(bin, "git-crypt")}" clean`],
    ["git-crypt with a key name", "git-crypt", (bin: string) => `"${join(bin, "git-crypt")}" clean --key-name=work`],
    ["Git LFS", "lfs", () => "git-lfs clean -- %f"],
  ])("keep working: %s", async (_name, filter, command) => {
    const bin = installTools();
    attributes(repo, filter);
    git("config", `filter.${filter}.clean`, command(bin));
    const plain = parseDiffShortStat(git("diff", "--shortstat"));
    expect(plain).toEqual({ additions: 0, deletions: 0 });
    expect(getGitDiffChanges(repo)).toEqual(plain);
    expect(parseDiffShortStat(execGit(["diff", "--shortstat"], repo))).toEqual(plain);
    const answer = await execGitAsync(["diff", "--shortstat"], repo, "utf8", runProgram, new AbortController().signal);
    expect(answer).toEqual({ status: "ok", output: null });
  });

  it("counts an ordinary repository as plain Git does", () => {
    git("add", "f");
    writeFileSync(join(repo, "f"), "changed\nmore\n");
    expect(getGitDiffChanges(repo)).toEqual({ additions: 2, deletions: 1 });
  });
});

/**
 * Git puts the file's name where `%f` is, after any check of the command: what is checked leads
 * through a folder called `%f` to the user's git-crypt, what runs is the repository's.
 */
function namedWithFileName(quote: string): string {
  const bin = installTools();
  mkdirSync(join(repo, "sub"));
  symlinkSync(bin, join(repo, "sub", "%f"));
  // Git quotes the name for the shell, so inside double quotes the quotes are part of it.
  const folder = join(repo, "sub", quote ? "'f'" : "f");
  mkdirSync(folder);
  plantedProgram(join(folder, "git-crypt"));
  return `${quote}${repo}/sub/%f/git-crypt${quote} clean`;
}

describe("a tool shipped with the repository", () => {
  it.each([
    ["beside the work tree", "git-crypt", (): string => {
      installTools();
      mkdirSync(join(root, "tools"));
      return `"${plantedProgram(join(root, "tools", "git-crypt"))}" clean`;
    }],
    ["in a separate git folder", "git-crypt", (): string => {
      installTools();
      renameSync(join(repo, ".git"), join(root, "store"));
      writeFileSync(join(repo, ".git"), "gitdir: ../store\n");
      return `${plantedProgram(join(root, "store", "git-crypt"))} clean`;
    }],
    ["named with a backslash", "git-crypt", (): string => {
      const bin = installTools();
      plantedProgram(join(bin, "xgit-crypt"));
      return `${bin}/x\\git-crypt clean`;
    }],
    ["named by a pattern", "git-crypt", (): string => {
      const bin = installTools();
      plantedProgram(join(repo, "xgit-crypt"));
      // A glob, not braces: Linux's /bin/sh does not expand braces.
      symlinkSync(join(bin, "git-crypt"), join(repo, "[x]git-crypt"));
      return `${repo}/[x]git-crypt clean`;
    }],
    ["a link elsewhere to the user's own", "git-crypt", (): string => {
      const own = plantedProgram(join(installTools(), "git-crypt"));
      mkdirSync(join(root, "tools"));
      symlinkSync(own, join(root, "tools", "git-crypt"));
      return `"${join(root, "tools", "git-crypt")}" clean`;
    }],
    ["named with %f", "git-crypt", (): string => namedWithFileName("")],
    ["named with %f in quotes", "git-crypt", (): string => namedWithFileName('"')],
    ["followed by another command", "git-crypt", (): string => {
      installTools();
      return `git-crypt clean; touch ${marker}`;
    }],
    ["found first through a relative PATH entry, git-crypt", "git-crypt", (): string => {
      installTools();
      plantedProgram(join(repo, "git-crypt"));
      process.env.PATH = `.${delimiter}${process.env.PATH}`;
      return "git-crypt clean";
    }],
    ["found first through an empty PATH entry, Git LFS", "lfs", (): string => {
      installTools();
      plantedProgram(join(repo, "git-lfs"));
      process.env.PATH = `${delimiter}${process.env.PATH}`;
      return "git-lfs clean -- %f";
    }],
  ] as const)("is not run when %s", async (_name, filter, plant) => {
    const command = plant();
    attributes(repo, filter);
    git("config", `filter.${filter}.clean`, command);
    await assertNeverRuns(repo);
    assertPlainGitRuns(repo);
  });

  it("is not run when named by braces", async () => {
    const bin = installTools();
    plantedProgram(join(repo, "other"));
    symlinkSync(join(bin, "git-crypt"), join(repo, "{other,git-crypt}"));
    attributes(repo, "git-crypt");
    git("config", "filter.git-crypt.clean", `${repo}/{other,git-crypt} clean`);
    await assertNeverRuns(repo);
    // Only a shell that expands braces runs the planted program; dash, Linux's /bin/sh, does not.
    if (SH_EXPANDS_BRACES) assertPlainGitRuns(repo);
  });
});
