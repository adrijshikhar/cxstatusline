import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getGitDiffChanges, parseDiffShortStat } from "../src/utils/git";
import { GitChangesWidget } from "../src/widgets/GitChanges";
import { DEFAULT_SETTINGS } from "../src/types/Settings";
import type { RenderContext } from "../src/types/RenderContext";

test("parseDiffShortStat counts what it finds, and nothing in other text", () => {
  expect(parseDiffShortStat(" 2 files changed, 14 insertions(+), 5 deletions(-)")).toEqual({ additions: 14, deletions: 5 });
  expect(parseDiffShortStat(" 1 file changed, 1 insertion(+)")).toEqual({ additions: 1, deletions: 0 });
  expect(parseDiffShortStat(" 1 file changed, 7 deletions(-)")).toEqual({ additions: 0, deletions: 7 });
  expect(parseDiffShortStat("nothing to commit")).toEqual({ additions: 0, deletions: 0 });
});

test("the counts are of staged and unstaged changes, and null when Git fails", () => {
  const runner = (args: string[]) => (args.includes("--cached") ? " 1 file changed, 5 insertions(+), 1 deletion(-)" : " 2 files changed, 10 insertions(+), 3 deletions(-)");
  expect(getGitDiffChanges("/fake/dir", runner)).toEqual({ additions: 15, deletions: 4 });
  expect(getGitDiffChanges("/fake/dir", () => { throw new Error("not a git repository"); })).toBeNull();
});

test("Git Changes shows the changes in the folder rather than the payload's, when it can", () => {
  const cwd = mkdtempSync(join(tmpdir(), "cxstatusline-git-test-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" });
  const show = (folder: string) => {
    const context: RenderContext = {
      data: { payload_version: 1, git: { changes: { additions: 7, deletions: 2 } }, session: { cwd: folder } },
      now: new Date(), terminalWidth: 80, isPreview: false, liveGit: true,
    };
    return new GitChangesWidget().render({ id: "git-changes", type: "git-changes" }, context, DEFAULT_SETTINGS);
  };
  try {
    git("init", "-q");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@test.com");
    const edit = (text: string) => writeFileSync(join(cwd, "sample.txt"), text);
    edit("line 1\n");
    git("add", "sample.txt");
    git("commit", "-qm", "initial");
    expect(show(cwd)).toBe("(+0,-0)");
    edit("line 1\nline 2\n");
    expect(show(cwd)).toBe("(+1,-0)");
    git("add", "sample.txt");
    edit("line 1\nline 2\nline 3\n");
    expect(show(cwd)).toBe("(+2,-0)");
    expect(show("/nonexistent/path/for/test")).toBe("(+7,-2)");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
