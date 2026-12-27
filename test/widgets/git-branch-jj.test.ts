import * as childProcess from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { GitBranchWidget } from "../../src/widgets/GitBranch";
import { DEFAULT_SETTINGS } from "../../src/types/Settings";
import type { RenderContext } from "../../src/types/RenderContext";
import { clearGitCache } from "../../src/utils/git";

describe("GitBranchWidget", () => {
  const widget = new GitBranchWidget();
  const show = (data: Omit<RenderContext["data"], "payload_version">, metadata?: Record<string, string>, isPreview = false) =>
    widget.render(
      { id: "git-branch", type: "git-branch", metadata },
      { data: { payload_version: 1, ...data }, now: new Date(), terminalWidth: 80, isPreview },
      DEFAULT_SETTINGS,
    );

  beforeEach(() => clearGitCache());

  it.each([
    { name: "collapses a plain branch to its first letter", branch: "main", expected: "⎇ m" },
    { name: "keeps the last segment full", branch: "fix/patch/👩‍💻tools", expected: "⎇ f/p/👩‍💻tools" },
    { name: "keeps characters of several code points whole", branch: "🇨🇳release/👩‍💻tools/e\u0301quipe/👍🏽fix/topic", expected: "⎇ 🇨🇳/👩‍💻/e\u0301/👍🏽/topic" },
  ])("fish style $name", ({ branch, expected }) => {
    expect(show({ git: { branch } }, { fishStyle: "true" })).toBe(expected);
  });

  it("f turns fish style on and off", () => {
    const item = { id: "git-branch", type: "git-branch" as const };
    const action = widget.getCustomKeybinds().find(({ key }) => key === "f")!.action;
    const on = widget.handleEditorAction(action, item)!;
    expect(widget.getEditorDisplay(on).modifierText).toBe("(fish-style)");
    expect(show({}, on.metadata, true)).toBe("⎇ m");
    expect(widget.handleEditorAction(action, on)).toEqual(item);
  });

  describe("on a detached HEAD", () => {
    let workspace: string;
    let nested: string;

    beforeEach(() => {
      workspace = fs.mkdtempSync(path.join(os.tmpdir(), "cxstatusline-git-branch-jj-"));
      nested = path.join(workspace, "code", "app");
      fs.mkdirSync(path.join(workspace, ".jj"));
      for (const repo of [workspace, nested]) {
        fs.mkdirSync(path.join(repo, ".git"), { recursive: true });
        fs.writeFileSync(path.join(repo, ".git", "HEAD"), "ref: refs/heads/main\n");
      }
    });
    afterEach(() => fs.rmSync(workspace, { recursive: true, force: true }));

    /** The widget in `cwd`, with a Git and a jj that find these roots; no root for none. */
    function detached(cwd: string, gitRoot: string, jjRoot?: string, metadata?: Record<string, string>) {
      const answer = (command: string, args: string[]) => {
        const asked = args.join(" ");
        if (command === "jj" || args.includes("root")) {
          if (jjRoot === undefined) throw new Error("Error: There is no jj repo in '.'");
          return `${jjRoot}\n`;
        }
        if (asked.includes("symbolic-ref")) throw new Error("fatal: ref HEAD is not a symbolic ref");
        if (asked.includes("rev-parse --show-toplevel")) return `${gitRoot}\n`;
        return asked.includes("rev-parse --short HEAD") ? "ddfb2de\n" : "";
      };
      const spy = spyOn(childProcess, "execFileSync").mockImplementation(answer as never);
      try {
        return show({ git: {}, session: { cwd } }, metadata);
      } finally {
        spy.mockRestore();
      }
    }

    it("shows the commit, which fish style leaves as it is", () => {
      expect(detached("/mock/repo", "", undefined, { fishStyle: "true" })).toBe("⎇ (ddfb2de)");
    });

    it("treats a colocated jj repo's detached HEAD as no branch", () => {
      expect(detached(workspace, workspace, workspace)).toBe("⎇ no git");
    });

    it("shows the commit in a git repo nested in a jj workspace", () => {
      expect(detached(nested, nested, workspace)).toBe("⎇ (ddfb2de)");
    });
  });
});
