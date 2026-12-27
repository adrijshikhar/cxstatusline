import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CHECK_STEP, couldNotRunText, failedLegs, issueText, reportFailure, type Job } from "../scripts/native-footer-issue";
import type { GhRunner } from "../scripts/gh";

const REPO = "adrijshikhar/cxstatusline";
const RUN = { repo: REPO, id: "77", url: `https://github.com/${REPO}/actions/runs/77` };

const NOW = Date.parse("2026-12-27T04:40:00Z");
const daysAgo = (days: number): string => new Date(NOW - days * 86_400_000).toISOString();
const COULD_NOT_RUN = "Native footer check could not run";

const job = (os: string, codex: string, conclusion: string, step = CHECK_STEP): Job => ({
  name: `footer (${os}, Codex ${codex})`,
  conclusion: conclusion === "skipped" ? "failure" : conclusion,
  steps: [{ name: "Set up job", conclusion: "success" }, { name: step, conclusion }],
});

/** Answers the reads, and records every call so that the writes can be checked exactly. */
function fakeGh(jobs: readonly Job[], open: readonly { number: number; title: string; updatedAt: string }[] = []) {
  const calls: string[][] = [];
  const gh: GhRunner = (args) => {
    calls.push([...args]);
    const stdout = args[0] === "api" ? JSON.stringify({ jobs }) : args[1] === "list" ? JSON.stringify(open) : "";
    return { status: 0, stdout, stderr: "" };
  };
  const writes = (): string[][] => calls.filter((c) => c[1] === "create" || c[1] === "comment");
  return { gh, calls, writes };
}

describe("native footer issue", () => {
  test("takes only the legs whose check of the footer did not pass", () => {
    const jobs = [
      job("macos-15", "0.181.0", "failure"),
      job("ubuntu-latest", "0.181.0", "cancelled"),
      job("macos-15", "0.178.0", "success"),
      // Setup failed, so the check was skipped and Codex was never tried.
      job("ubuntu-latest", "0.178.0", "skipped"),
      job("ubuntu-latest", "0.178.0", "failure", "Run bun install"),
      { name: "versions", conclusion: "failure", steps: [{ name: CHECK_STEP, conclusion: "failure" }] },
    ];
    expect(failedLegs(jobs)).toEqual([{ os: "macos-15", codex: "0.181.0" }, { os: "ubuntu-latest", codex: "0.181.0" }]);
  });

  test("opens one issue for each failed version, holding the run and the systems only", () => {
    const fake = fakeGh([job("macos-15", "0.181.0", "failure"), job("ubuntu-latest", "0.181.0", "failure"), job("macos-15", "0.178.0", "failure")]);
    reportFailure(fake.gh, RUN);
    const create = (version: string, ...systems: string[]) =>
      ["issue", "create", "-R", REPO, "--title", `Native footer fails in Codex ${version}`, "--body", issueText(version, systems, RUN.url)];
    expect(fake.writes()).toEqual([create("0.181.0", "macos-15", "ubuntu-latest"), create("0.178.0", "macos-15")]);
    expect(issueText("0.181.0", ["macos-15", "ubuntu-latest"], RUN.url)).toBe(
      `The check of the footer failed in Codex 0.181.0.\n\n- macos-15\n- ubuntu-latest\n\nRun: ${RUN.url}\n`,
    );
    expect(fake.calls[0]).toEqual(["api", `repos/${REPO}/actions/runs/77/jobs?per_page=100`]);
  });

  test("comments on the open issue of the same title, and not on a near one", () => {
    const open = [
      { number: 4, title: "Native footer fails in Codex 0.181.0-alpha.1", updatedAt: daysAgo(30) },
      { number: 9, title: "Native footer fails in Codex 0.181.0", updatedAt: daysAgo(7) },
    ];
    const fake = fakeGh([job("macos-15", "0.181.0", "failure")], open);
    reportFailure(fake.gh, RUN, NOW);
    expect(fake.writes()).toEqual([["issue", "comment", "9", "-R", REPO, "--body", issueText("0.181.0", ["macos-15"], RUN.url)]]);
  });

  test("leaves an open issue alone for 6 days after its last update", () => {
    const writesAfter = (days: number): number => {
      const fake = fakeGh([job("macos-15", "0.181.0", "failure")], [{ number: 9, title: "Native footer fails in Codex 0.181.0", updatedAt: daysAgo(days) }]);
      reportFailure(fake.gh, RUN, NOW);
      return fake.writes().length;
    };
    expect([writesAfter(1), writesAfter(5.9), writesAfter(6.1)]).toEqual([0, 0, 1]);
  });

  test("opens one issue of a fixed title when the run failed before any check of the footer", () => {
    const cases: readonly (readonly Job[])[] = [
      // npm was down or answered with something else, so there is no leg.
      [{ name: "versions", conclusion: "failure", steps: [] }, { name: "footer", conclusion: "skipped" }],
      // Set-up failed in every leg.
      [job("macos-15", "0.181.0", "skipped"), job("ubuntu-latest", "0.181.0", "skipped")],
      // A lost runner leaves the step without a conclusion.
      [{ name: "footer (macos-15, Codex 0.181.0)", conclusion: "failure", steps: [{ name: CHECK_STEP, conclusion: null }] }, job("ubuntu-latest", "0.181.0", "success")],
    ];
    const failed = [["versions"], ["footer (macos-15, Codex 0.181.0)", "footer (ubuntu-latest, Codex 0.181.0)"], ["footer (macos-15, Codex 0.181.0)"]];
    cases.forEach((jobs, i) => {
      // The job writing the issue is still running.
      const fake = fakeGh([...jobs, { name: "issue", conclusion: null }]);
      reportFailure(fake.gh, RUN, NOW);
      expect(fake.writes()).toEqual([["issue", "create", "-R", REPO, "--title", COULD_NOT_RUN, "--body", couldNotRunText(failed[i]!, RUN.url)]]);
    });
    expect(couldNotRunText(["versions"], RUN.url)).toBe(`The check of the footer could not run. These jobs failed:\n\n- versions\n\nRun: ${RUN.url}\n`);
  });

  test("comments on the open could-not-run issue", () => {
    const fake = fakeGh([{ name: "versions", conclusion: "failure" }], [{ number: 3, title: COULD_NOT_RUN, updatedAt: daysAgo(7) }]);
    reportFailure(fake.gh, RUN, NOW);
    expect(fake.writes()).toEqual([["issue", "comment", "3", "-R", REPO, "--body", couldNotRunText(["versions"], RUN.url)]]);
  });

  test("writes nothing when no job failed", () => {
    const fake = fakeGh([job("macos-15", "0.181.0", "success")]);
    expect(reportFailure(fake.gh, RUN, NOW)).toEqual([]);
    expect(fake.writes()).toEqual([]);
  });

  test("tries every version before failing", () => {
    const fake = fakeGh([job("macos-15", "0.181.0", "failure"), job("macos-15", "0.178.0", "failure")]);
    const gh: GhRunner = (args) => args[1] === "create" && args[5]!.endsWith("0.181.0")
      ? { status: 1, stdout: "", stderr: "server error" }
      : fake.gh(args);
    expect(() => reportFailure(gh, RUN, NOW)).toThrow(/0\.181\.0.*server error/s);
    expect(fake.writes().map((c) => c[5])).toEqual(["Native footer fails in Codex 0.178.0"]);
  });

  test("fails on an unreadable issue list instead of opening a second issue", () => {
    const gh: GhRunner = (args) => args[0] === "api"
      ? { status: 0, stdout: JSON.stringify({ jobs: [job("macos-15", "0.181.0", "failure")] }), stderr: "" }
      : { status: 1, stdout: "", stderr: "rate limited" };
    expect(() => reportFailure(gh, RUN)).toThrow(/gh issue list/);
  });

  test("reads the job and step names that the workflow really uses", () => {
    const workflow = readFileSync(join(import.meta.dir, "..", ".github", "workflows", "native-footer.yml"), "utf8");
    expect(workflow).toContain("name: footer (${{ matrix.os }}, Codex ${{ matrix.codex }})");
    expect(workflow).toContain(`- name: ${CHECK_STEP}\n`);
  });

  test("the workflow reports failures before the check, and builds ahead of it", () => {
    const workflow = readFileSync(join(import.meta.dir, "..", ".github", "workflows", "native-footer.yml"), "utf8");
    expect(workflow).toContain("needs: [versions, footer]");
    expect(workflow).toContain("needs.versions.result == 'failure'");
    const build = workflow.indexOf("- run: bun run build\n");
    expect(build).toBeGreaterThan(-1);
    expect(build).toBeLessThan(workflow.indexOf(`- name: ${CHECK_STEP}`));
  });
});
