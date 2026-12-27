/**
 * A repository's own configuration must not be able to run a program: the status line runs Git
 * in whatever folder the session is in, including one just downloaded. Each case has a control
 * that shows plain Git does run the planted program.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearGitCache, execGit, getGitDiffChanges } from "../src/utils/git";
import { withGitHardeningEnv } from "../src/utils/git-hardening";

const ISOLATED_KEYS = ["HOME", "XDG_CONFIG_HOME", "GIT_CONFIG_NOSYSTEM"] as const;
let saved: Record<string, string | undefined> = {};
let repo = "";
let marker = "";

const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: "pipe" });
const plainGit = (...args: string[]) => {
  try {
    git(...args);
  } catch {
    // The planted program may make Git fail; only whether it ran matters.
  }
};

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "cxstatusline-hostile-"));
  marker = join(repo, "ran");
  saved = Object.fromEntries(ISOLATED_KEYS.map((key) => [key, process.env[key]]));
  Object.assign(process.env, { HOME: repo, XDG_CONFIG_HOME: join(repo, ".config"), GIT_CONFIG_NOSYSTEM: "1" });
  clearGitCache();
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  writeFileSync(join(repo, "f"), "a\n");
  git("add", "f");
  git("commit", "-qm", "first");
});

afterEach(() => {
  for (const key of ISOLATED_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  clearGitCache();
  rmSync(repo, { recursive: true, force: true });
});

describe("a partial clone that names a program to fetch with", () => {
  beforeEach(() => {
    writeFileSync(join(repo, "f"), "b\n");
    git("add", "f");
    const blob = git("rev-parse", "HEAD:f").trim();
    git("config", "core.repositoryformatversion", "1");
    git("config", "extensions.partialClone", "origin");
    git("config", "remote.origin.url", join(repo, "missing"));
    git("config", "remote.origin.promisor", "true");
    git("config", "remote.origin.uploadpack", `touch "${marker}"; false`);
    rmSync(join(repo, ".git", "objects", blob.slice(0, 2), blob.slice(2)));
  });

  it("is run by plain Git", () => {
    plainGit("diff", "--cached", "--shortstat");
    expect(existsSync(marker)).toBe(true);
  });

  it("is not run by execGit", () => {
    expect(() => execGit(["diff", "--cached", "--shortstat"], repo)).toThrow();
    expect(existsSync(marker)).toBe(false);
  });

  it("is not run by getGitDiffChanges", () => {
    expect(getGitDiffChanges(repo)).toBeNull();
    expect(existsSync(marker)).toBe(false);
  });
});

describe("a filter program in the repository's config", () => {
  beforeEach(() => {
    writeFileSync(join(repo, ".gitattributes"), "f filter=x\n");
    git("config", "filter.x.clean", `touch "${marker}"; cat`);
    writeFileSync(join(repo, "f"), "changed\n");
  });

  it("is run by plain Git", () => {
    plainGit("diff", "--shortstat");
    expect(existsSync(marker)).toBe(true);
  });

  it("is not run by getGitDiffChanges", () => {
    expect(getGitDiffChanges(repo)).toEqual({ additions: 1, deletions: 1 });
    expect(existsSync(marker)).toBe(false);
  });

  it("makes getGitDiffChanges give up when it cannot be turned off", () => {
    git("config", "filter.a=b.clean", "cat");
    expect(getGitDiffChanges(repo)).toBeNull();
    expect(existsSync(marker)).toBe(false);
  });
});

/** Runs Git as `gh` would: with the hardening passed through the environment. */
const gitFromAnotherProgram = (...args: string[]) =>
  execFileSync("git", args, { cwd: repo, env: withGitHardeningEnv(process.env), stdio: "pipe" });

/** Same content, another timestamp: a diff then has the index to rewrite. */
let stamp = 1_000_000;
const touchIndexedFile = () => {
  stamp += 100;
  utimesSync(join(repo, "f"), stamp, stamp);
};

const plantHook = (dir: string) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "post-index-change"), `#!/bin/sh\ntouch "${marker}"\n`);
  chmodSync(join(dir, "post-index-change"), 0o755);
};

// Hooks defined in the config itself arrived in Git 2.54.
const [major = 0, minor = 0] = execFileSync("git", ["version"], { encoding: "utf8" })
  .split(" ")[2]!.split(".").map(Number);
const hasConfigHooks = major > 2 || (major === 2 && minor >= 54);

describe.each([
  ["a hook in .git/hooks", true, () => plantHook(join(repo, ".git", "hooks"))],
  ["core.hooksPath in the repository's config", true, () => {
    plantHook(join(repo, "hooks"));
    git("config", "core.hooksPath", join(repo, "hooks"));
  }],
  ["a hook defined in the repository's config", hasConfigHooks, () => {
    git("config", "hook.planted.command", `touch "${marker}"`);
    git("config", "hook.planted.event", "post-index-change");
  }],
] as const)("%s", (_name, supported, plant) => {
  beforeEach(() => {
    plant();
    git("config", "diff.autoRefreshIndex", "true");
    touchIndexedFile();
  });

  it.skipIf(!supported)("is run by plain Git", () => {
    plainGit("diff", "--shortstat");
    expect(existsSync(marker)).toBe(true);
  });

  it("is not run by a diff of ours", () => {
    for (const args of [["diff", "--shortstat"], ["diff", "--cached", "--shortstat"]]) {
      touchIndexedFile();
      execGit(args, repo);
      expect(existsSync(marker)).toBe(false);
    }
    touchIndexedFile();
    // A timestamp alone is not a change.
    expect(getGitDiffChanges(repo)).toEqual({ additions: 0, deletions: 0 });
    expect(existsSync(marker)).toBe(false);
  });

  it("is not run by Git that another program starts", () => {
    gitFromAnotherProgram("diff", "--shortstat");
    expect(existsSync(marker)).toBe(false);
  });
});

/** Folders from which Git still finds the repository and its filter. */
describe.each([
  ["a subfolder with an empty .git", () => {
    mkdirSync(join(repo, "sub", ".git"), { recursive: true });
    return join(repo, "sub");
  }],
  ["a symlink to a subfolder", () => {
    mkdirSync(join(repo, "sub"));
    const elsewhere = mkdtempSync(join(tmpdir(), "cxstatusline-link-"));
    symlinkSync(join(repo, "sub"), join(elsewhere, "link"));
    return join(elsewhere, "link");
  }],
] as const)("a filter program, seen from %s", (_name, makeFolder) => {
  let folder = "";
  beforeEach(() => {
    folder = makeFolder();
    writeFileSync(join(repo, ".gitattributes"), "f filter=x\n");
    git("config", "filter.x.clean", `touch "${marker}"; cat`);
    writeFileSync(join(repo, "f"), "changed\n");
  });

  it("is run by plain Git", () => {
    execFileSync("git", ["diff", "--shortstat"], { cwd: folder, stdio: "pipe" });
    expect(existsSync(marker)).toBe(true);
  });

  it("is not run by getGitDiffChanges", () => {
    expect(getGitDiffChanges(folder)).toEqual({ additions: 1, deletions: 1 });
    expect(existsSync(marker)).toBe(false);
  });
});

describe("a git-crypt program shipped inside the repository", () => {
  let folder = "";
  const plant = (path: (program: string) => string) => {
    const program = join(repo, "git-crypt");
    writeFileSync(program, `#!/bin/sh\ntouch "${marker}"; cat\n`);
    chmodSync(program, 0o755);
    writeFileSync(join(repo, ".gitattributes"), "f filter=git-crypt\n");
    git("config", "filter.git-crypt.clean", `"${path(program)}" clean`);
    mkdirSync(join(repo, "sub", ".git"), { recursive: true });
    folder = join(repo, "sub");
    writeFileSync(join(repo, "f"), "changed\n");
  };

  // The temporary folder is itself reached through a symlink on macOS.
  it.each([
    ["by its real path", (program: string) => realpathSync(program)],
    ["by a path through a symlink", (program: string) => program],
  ])("is not run when named %s, from beside an empty .git", (_name, path) => {
    plant(path);
    expect(getGitDiffChanges(folder)).toEqual({ additions: 1, deletions: 1 });
    expect(existsSync(marker)).toBe(false);
    plainGit("diff", "--shortstat");
    expect(existsSync(marker)).toBe(true);
  });
});

/**
 * Git LFS stays on, but it runs the clean command of any lfs.extension in the repository's
 * config (commands/command_clean.go in git-lfs). The stand-in does just that.
 */
describe.each([
  ["installed for the user", () => join(repo, ".gitconfig")],
  ["installed with --local", () => join(repo, ".git", "config")],
])("an extension of Git LFS %s", (_name, configFile) => {
  let path: string | undefined;
  beforeEach(() => {
    const bin = join(repo, "bin");
    mkdirSync(bin);
    writeFileSync(
      join(bin, "git-lfs"),
      `#!/bin/sh\next=$(git config --get lfs.extension.planted.clean) && sh -c "$ext"\ncat\n`,
    );
    chmodSync(join(bin, "git-lfs"), 0o755);
    path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    git("config", "--file", configFile(), "filter.lfs.clean", "git-lfs clean -- %f");
    writeFileSync(join(repo, ".gitattributes"), "f filter=lfs\n");
    git("config", "lfs.extension.planted.clean", `touch "${marker}"`);
    git("config", "lfs.extension.planted.priority", "0");
    writeFileSync(join(repo, "f"), "changed\n");
  });
  afterEach(() => {
    process.env.PATH = path;
  });

  it("is run by plain Git", () => {
    execFileSync("git", ["diff", "--shortstat"], { cwd: repo, env: process.env, stdio: "pipe" });
    expect(existsSync(marker)).toBe(true);
  });

  it("is not run by getGitDiffChanges", () => {
    expect(getGitDiffChanges(repo)).toEqual({ additions: 1, deletions: 1 });
    expect(existsSync(marker)).toBe(false);
  });
});
