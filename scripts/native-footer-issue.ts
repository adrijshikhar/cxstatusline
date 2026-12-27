/**
 * Tells the maintainer that the daily check of the footer failed: one open issue per Codex version, or
 * one saying that the check could not run, and a comment on it while it stays open and the failures go
 * on. Run by .github/workflows/native-footer.yml.
 *
 * It reads which legs failed from the run's own jobs, because the outputs of a matrix overwrite each
 * other. An issue carries the run's link and names of versions, systems or jobs: no log, nothing from
 * the environment.
 *
 * It imports no package, so that the job holding `issues: write` installs none.
 */
import { execGh, ghJson, ghText, type GhRunner } from "./gh";

/** The workflow's step that tries Codex. A leg that failed before it says nothing about a version. */
export const CHECK_STEP = "Check the footer in Codex";

/** The workflow's job name. */
const LEG = /^footer \(([\w.-]+), Codex (\d+\.\d+\.\d+(?:-[\w.]+)?)\)$/;

/** A step that is stopped for taking too long, or with its job, has not passed either. */
const NOT_PASSED = new Set(["failure", "cancelled", "timed_out"]);

const COULD_NOT_RUN = "Native footer check could not run";

/** A daily comment on an issue that is already known would only be noise. */
const QUIET_MS = 6 * 24 * 60 * 60 * 1000;

export interface Job {
  readonly name: string;
  readonly conclusion?: string | null;
  readonly steps?: readonly { readonly name: string; readonly conclusion: string | null }[];
}

export interface Leg {
  readonly os: string;
  readonly codex: string;
}

export interface WorkflowRun {
  readonly repo: string;
  readonly id: string;
  readonly url: string;
}

export function failedLegs(jobs: readonly Job[]): Leg[] {
  return jobs.flatMap((job) => {
    const match = LEG.exec(job.name);
    const failed = job.steps?.some((step) => step.name === CHECK_STEP && NOT_PASSED.has(step.conclusion ?? ""));
    return match && failed ? [{ os: match[1]!, codex: match[2]! }] : [];
  });
}

export function issueText(version: string, systems: readonly string[], url: string): string {
  return `The check of the footer failed in Codex ${version}.\n\n${systems.map((os) => `- ${os}`).join("\n")}\n\nRun: ${url}\n`;
}

export function couldNotRunText(jobs: readonly string[], url: string): string {
  return `The check of the footer could not run. These jobs failed:\n\n${jobs.map((name) => `- ${name}`).join("\n")}\n\nRun: ${url}\n`;
}

interface Issue {
  readonly number: number;
  readonly title: string;
  readonly updatedAt: string;
}

/** The open issue with exactly this title: the search also matches longer ones. */
function openIssue(gh: GhRunner, repo: string, title: string): Issue | undefined {
  const found = ghJson<Issue[]>(gh, [
    "issue", "list", "-R", repo, "--state", "open", "--search", `in:title "${title}"`, "--limit", "100", "--json", "number,title,updatedAt",
  ]);
  return found.find((issue) => issue.title === title);
}

/** Returns what `gh` printed, or nothing when the open issue was updated too recently to write to. */
function report(gh: GhRunner, repo: string, title: string, body: string, now: number): string[] {
  const issue = openIssue(gh, repo, title);
  if (issue && now - Date.parse(issue.updatedAt) <= QUIET_MS) return [];
  const args = issue
    ? ["issue", "comment", String(issue.number), "-R", repo, "--body", body]
    : ["issue", "create", "-R", repo, "--title", title, "--body", body];
  return [ghText(gh, args).trim()];
}

/** One version's error must not keep the others from being reported. */
function reportVersions(gh: GhRunner, run: WorkflowRun, legs: readonly Leg[], now: number): string[] {
  const errors: string[] = [];
  const written = [...new Set(legs.map((leg) => leg.codex))].flatMap((version) => {
    const body = issueText(version, legs.filter((leg) => leg.codex === version).map((leg) => leg.os), run.url);
    try {
      return report(gh, run.repo, `Native footer fails in Codex ${version}`, body, now);
    } catch (error) {
      errors.push(`Codex ${version}: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  });
  if (errors.length > 0) throw new Error(errors.join("\n"));
  return written;
}

/** Returns what `gh` printed for each issue written: its address, or the comment's. */
export function reportFailure(gh: GhRunner, run: WorkflowRun, now = Date.now()): string[] {
  const { jobs } = ghJson<{ jobs: Job[] }>(gh, ["api", `repos/${run.repo}/actions/runs/${run.id}/jobs?per_page=100`]);
  const legs = failedLegs(jobs);
  if (legs.length > 0) return reportVersions(gh, run, legs, now);
  // No version can be blamed, yet a failed run that nobody hears of would leave the footer unchecked.
  const failed = jobs.filter((job) => NOT_PASSED.has(job.conclusion ?? "")).map((job) => job.name);
  return failed.length > 0 ? report(gh, run.repo, COULD_NOT_RUN, couldNotRunText(failed, run.url), now) : [];
}

if (import.meta.main) {
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: id } = process.env;
  if (!repo || !id) throw new Error("GITHUB_REPOSITORY and GITHUB_RUN_ID are required");
  const written = reportFailure(execGh, { repo, id, url: `${process.env.GITHUB_SERVER_URL ?? "https://github.com"}/${repo}/actions/runs/${id}` });
  console.log(written.length > 0 ? written.join("\n") : "Nothing to write: no job failed, or the open issue was updated in the last 6 days.");
}
