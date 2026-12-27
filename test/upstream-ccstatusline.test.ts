import { describe, expect, it } from "bun:test";
import {
  checkExistingParityIssue,
  formatParityIssueBody,
  runCcstatuslineWatch,
  type CcCompare,
  type CcRelease,
  type UpstreamConfig,
} from "../scripts/upstream-ccstatusline";
import type { GhRunner } from "../scripts/gh";
import config from "../scripts/upstream-ccstatusline.json";

describe("upstream-ccstatusline", () => {
  const sampleConfig: UpstreamConfig = {
    repo: "sirmalloc/ccstatusline",
    baseCommit: "6a3d855b82faf75b249155dcfa1624780f89cbbd",
  };

  const sampleRelease: CcRelease = {
    tag_name: "v2.2.29",
    name: "v2.2.29",
    body: "## Changes\n- Add configurable numeric precision",
    html_url: "https://github.com/sirmalloc/ccstatusline/releases/tag/v2.2.29",
    published_at: "2026-09-03T19:28:48Z",
  };

  const sampleCompare: CcCompare = {
    total_commits: 2,
    commits: [
      {
        sha: "abc1234567890",
        commit: { message: "feat: add numeric precision\n\nLonger details" },
        html_url: "https://github.com/sirmalloc/ccstatusline/commit/abc1234",
      },
      {
        sha: "def5678901234",
        commit: { message: "fix: avoid leaking temp files" },
        html_url: "https://github.com/sirmalloc/ccstatusline/commit/def5678",
      },
    ],
    html_url: "https://github.com/sirmalloc/ccstatusline/compare/base...v2.2.29",
  };

  it("formats parity issue body with release details and commit list", () => {
    const body = formatParityIssueBody(sampleConfig, sampleRelease, sampleCompare);
    expect(body).toContain("## 🔔 Upstream Parity Alert: `ccstatusline` v2.2.29");
    expect(body).toContain("2 new commit(s)");
    expect(body).toContain("feat: add numeric precision");
    expect(body).toContain("fix: avoid leaking temp files");
    expect(body).toContain("Add configurable numeric precision");
  });

  it("checks existing issues correctly", () => {
    const mockGhEmpty: GhRunner = () => ({ status: 0, stdout: "[]", stderr: "" });
    expect(checkExistingParityIssue(mockGhEmpty, "v2.2.29").exists).toBe(false);

    const mockGhFound: GhRunner = () => ({
      status: 0,
      stdout: JSON.stringify([
        { number: 42, title: "Upstream Parity: ccstatusline v2.2.29 released", url: "https://github.com/owner/repo/issues/42" },
      ]),
      stderr: "",
    });
    const found = checkExistingParityIssue(mockGhFound, "v2.2.29");
    expect(found.exists).toBe(true);
    expect(found.url).toBe("https://github.com/owner/repo/issues/42");
  });

  /** `gh` with one release, `compare` since the baseline and no open issue; `created` counts the issues made. */
  function watch(compare: Partial<CcCompare>, dryRun = false) {
    const made = { created: 0 };
    const answers: readonly [string, unknown][] = [
      ["repos/sirmalloc/ccstatusline/releases/latest", sampleRelease],
      [`repos/sirmalloc/ccstatusline/compare/${config.baseCommit}...v2.2.29`, compare],
      ["list", []],
    ];
    const ghRunner: GhRunner = (args) => {
      if (args[0] === "issue" && args[1] === "create") {
        made.created += 1;
        return { status: 0, stdout: "https://github.com/owner/repo/issues/43", stderr: "" };
      }
      const answer = answers.find(([asked]) => args[1] === asked)?.[1];
      return { status: 0, stdout: answer === undefined ? "" : JSON.stringify(answer), stderr: "" };
    };
    return { made, result: runCcstatuslineWatch({ ghRunner, dryRun }) };
  }

  it("has a whole commit as its baseline", () => {
    expect(config.baseCommit).toMatch(/^[0-9a-f]{40}$/);
  });

  it("does nothing when there are no new commits, or in a dry run", async () => {
    const upToDate = watch({ total_commits: 0, commits: [], html_url: "" });
    expect(await upToDate.result).toMatchObject({ action: "up_to_date", newCommitsCount: 0 });
    const dry = watch(sampleCompare, true);
    expect(await dry.result).toMatchObject({ action: "dry_run", newCommitsCount: 2, releaseTag: "v2.2.29" });
    expect(upToDate.made.created + dry.made.created).toBe(0);
  });

  it("creates issue when new commits exist and no issue is open", async () => {
    const { made, result } = watch(sampleCompare);
    expect(await result).toMatchObject({ action: "issue_created", releaseTag: "v2.2.29", detail: "https://github.com/owner/repo/issues/43" });
    expect(made.created).toBe(1);
  });
});
