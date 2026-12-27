import { describe, expect, it } from "bun:test";
import {
  classifyCommit,
  formatTriageTable,
  loadUpstreamConfig,
  parseCompareResult,
  runApplyBaseline,
} from "../scripts/port-upstream";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("port-upstream helpers", () => {
  it("parses compare payload into commit entries", () => {
    const raw = {
      total_commits: 1,
      commits: [
        {
          sha: "747b7f1427bf678d4d2f2fd632437a1feed1ed1f",
          commit: { message: "feat(widgets): give the remaining git and jj widgets symbol slots (#574)" },
          html_url: "https://github.com/sirmalloc/ccstatusline/commit/747b7f1",
        },
      ],
    };
    const parsed = parseCompareResult(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.shortSha).toBe("747b7f1");
    expect(parsed[0]?.title).toBe("feat(widgets): give the remaining git and jj widgets symbol slots (#574)");
    expect(parsed[0]?.category).toBe("A (Direct)");
  });

  it("formats triage table as markdown", () => {
    const commits = [
      {
        shortSha: "747b7f1",
        title: "feat(widgets): git symbols (#574)",
        category: "A (Direct)" as const,
        url: "https://...",
      },
    ];
    const table = formatTriageTable(commits);
    expect(table).toContain("| SHA | Category | Title |");
    expect(table).toContain("| 747b7f1 | A (Direct) | feat(widgets): git symbols (#574) |");
  });

  it.each([
    ["feat(widgets): give remaining git widgets symbol slots (#574)", "A (Direct)"],
    ["feat(usage): let reset timers hide no-data placeholders (#542)", "B (Adapt)"],
    ["feat(auth): read claude token from macos keychain (#573)", "C (Skip)"],
    ["chore(deps-dev): bump typescript from 5.4 to 5.5 (#578)", "D (Tooling)"],
  ])("classifies %s as %s", (title, category) => {
    expect(classifyCommit(title)).toBe(category as never);
  });

  describe("baseline configuration management", () => {
    it("updates baseline commit in config file", () => {
      const tempDir = mkdtempSync(join(tmpdir(), "upstream-test-"));
      const configPath = join(tempDir, "upstream-test.json");
      try {
        writeFileSync(
          configPath,
          JSON.stringify({ repo: "sirmalloc/ccstatusline", baseCommit: "016be1fcf19453bd4362439b197e9cf841d7006a" }, null, 2),
          "utf8",
        );

        const targetSha = "05554cd087249167d570aed3c869915b6a18d4d2";
        runApplyBaseline(targetSha, configPath);

        const updated = loadUpstreamConfig(configPath);
        expect(updated.baseCommit).toBe(targetSha);
        expect(updated.repo).toBe("sirmalloc/ccstatusline");
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    });

    it("throws when empty commit SHA is provided", () => {
      expect(() => runApplyBaseline("")).toThrow("Invalid commit SHA");
    });
  });
});
