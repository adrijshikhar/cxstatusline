import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, renameSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { areas, checks, evaluate, inspect, main, nextStage, rustSkills } from "../scripts/review";
import type { GhRunner } from "../scripts/gh";

const target = mkdtempSync(join(tmpdir(), "cx-review-"));
const git = (...args: string[]) => execFileSync("git", ["-C", target, "-c", "core.hooksPath=disabled",
  "-c", "commit.gpgSign=false", "-c", "user.email=review@example.invalid", "-c", "user.name=Test", ...args],
  { encoding: "utf8" }).trim();
const options = { target, pr: 7, bounded: false };
let head: string, base: string;
beforeAll(() => {
  git("init", "-q", "-b", "main");
  mkdirSync(join(target, "docs"));
  writeFileSync(join(target, "docs/old.md"), "before");
  writeFileSync(join(target, "obsolete.ts"), "obsolete");
  git("add", "."); git("commit", "-qm", "base");
  git("switch", "-qc", "feat/review");
  mkdirSync(join(target, "website"));
  renameSync(join(target, "docs/old.md"), join(target, "website/new.md"));
  rmSync(join(target, "obsolete.ts"));
  git("add", "-A"); git("commit", "-qm", "changes");
  head = git("rev-parse", "HEAD");
  git("switch", "-q", "main");
  writeFileSync(join(target, "unrelated"), "outside review");
  git("add", "."); git("commit", "-qm", "advance base");
  base = git("rev-parse", "HEAD");
  git("update-ref", "refs/remotes/origin/main", base);
  git("switch", "-q", "feat/review");
});
afterAll(() => rmSync(target, { recursive: true, force: true }));

function github() {
  const pull = { number: 7, state: "open", head: { sha: head, ref: "feat/review" }, base: { sha: base, ref: "main" }, body: "A change" };
  const run = {
    id: 42, head_sha: head, event: "pull_request", path: ".github/workflows/ci.yml",
    status: "completed", conclusion: "success", pull_requests: [structuredClone(pull)]
  };
  const jobs = ["node (22)", "node (26)", "Blood Browser editor", "check"].map(name =>
    ({ name, status: "completed", conclusion: "success", head_sha: head }));
  const gh: GhRunner = args => {
    expect(args.slice(0, 3)).toEqual(["api", "--method", "GET"]);
    const url = args[3]!;
    const data = url.endsWith("/pulls/7") ? pull : url.includes("/workflows/ci.yml/runs?") ?
      { workflow_runs: [run] } : { jobs, total_count: jobs.length };
    return { stdout: JSON.stringify(data), stderr: "", status: 0 };
  };
  return { gh, pull, run, jobs };
}
test("preflight pins an exact PR and reviews both rename paths and deletions since the merge base", () => {
  const { gh, pull } = github();
  const state = inspect(options, gh);
  expect(state.snapshot.mergeBase).toBe(git("rev-parse", "HEAD^"));
  expect([...state.files].sort()).toEqual(["docs/old.md", "obsolete.ts", "website/new.md"]);
  expect(state.snapshot.areas).toEqual(["docs", "website"]);
  expect(state.ci.status).toBe("pass");
  expect(inspect({ target, base: "main", head, bounded: false }, gh).ci.status).toBe("pass");
  expect(() => inspect({ target, base: "main", head: base, bounded: false }, gh)).toThrow("head");
  pull.head.sha = base;
  expect(() => inspect(options, gh)).toThrow("mismatch");
  expect(git("status", "--porcelain")).toBe("");
});
test("route ownership adds all relevant checks", () => {
  for (const file of ["src/codex/env.ts", "src/legacy/install.ts", "src/paths.ts", "src/commands/install.ts"]) {
    expect(areas([file])).toEqual(["native", "core"]);
  }
  expect(areas([".githooks/pre-push", "test/review.test.ts", "docs/pr-review.md"])).toEqual(["docs", "ci", "tests", "review"]);
  expect(areas(["rust/provider/src/lib.rs"])).toContain("rust");
  expect(rustSkills([]).map(p => p.verified)).toEqual([false, false]);
});
test("pending, missing, skipped, stale or incomplete native CI cannot certify a change", () => {
  const { gh, run, jobs } = github();
  const status = () => checks(gh, head, base, 7, false).status;
  expect(checks(gh, head, base, 7, true).status).toBe("unverified");
  run.pull_requests[0]!.base.sha = head;
  expect(status()).toBe("unverified");
  expect(checks(gh, head, base, undefined, false).status).toBe("unverified");
  run.pull_requests[0]!.base.sha = base;
  const job = jobs[0]!;
  job.head_sha = base;
  expect(status()).toBe("unverified");
  job.head_sha = head;
  job.status = "in_progress";
  expect(status()).toBe("unverified");
  job.status = "completed"; job.conclusion = "skipped";
  expect(status()).toBe("unverified");
  job.conclusion = "failure";
  expect(status()).toBe("fail");
  jobs.pop();
  expect(status()).toBe("unverified");
});

const pass = { status: "pass", evidence: "verified contract" };
const draft = {
  coverage: "full", G1: pass, G2: pass, prior: [], findings: [],
  lenses: { spec: "intent", contracts: "behavior", tests: "CI", conventions: "style", hygiene: "files" }
};
function issue(id: string, severity = "MAJOR") {
  return { id, severity, file: "website/new.md", line: 1, evidence: "missing content", action: "restore " + id };
}
test("deductions apply once, caps and verdict precedence honor missing evidence", () => {
  const state = inspect(options, github().gh);
  const score = (patch: object) => evaluate({ ...draft, snapshot: state.hash, ...patch }, state);
  const findings = [issue("a")];
  expect(score({}).verdict).toBe("READY");
  expect(score({ G1: { status: "fail", evidence: "contract" }, findings })).toMatchObject({ score: 6, verdict: "FIX-AND-RERUN" });
  expect(score({ G1: { status: "fail", evidence: "contract", finding: "a" }, findings })).toMatchObject({ score: 7, failures: 0 });
  expect(score({ coverage: "partial", findings })).toMatchObject({ score: 7, verdict: "UNVERIFIED" });
  expect(score({ findings: ["a", "b", "c"].map(id => issue(id)) }).verdict).toBe("NOT-READY");
  expect(score({ findings: ["a", "b", "c"].map(id => issue(id, "MINOR")) })).toMatchObject({ score: 8.5, verdict: "FIX-AND-RERUN" });
  expect(() => score({ findings: [issue("a"), issue("a")] })).toThrow("Duplicate");
  expect(() => score({ snapshot: "stale" })).toThrow("snapshot");
  expect(() => score({ lenses: {} })).toThrow();
  state.skills = rustSkills([]);
  expect(score({}).verdict).toBe("UNVERIFIED");
  expect(score({ findings: [issue("a", "BLOCKING")] })).toMatchObject({ score: 4, verdict: "NOT-READY" });
});
test("bounded attempts require dispositions, retry identical verification, and stop on stalls or budget", () => {
  const state = inspect(options, github().gh);
  const input = { ...draft, snapshot: state.hash, findings: [issue("one")] };
  const initial = evaluate(input, state);
  const first = { ...initial, hash: state.hash, head, stage: "A1", run: "one" };
  expect(nextStage([first], state.hash, true)).toBe("A2");
  const suspended = { ...first, verdict: "UNVERIFIED" };
  expect(nextStage([suspended], state.hash, true)).toBe("A1");
  expect(nextStage([suspended], "changed", true)).toBe("A2");
  expect(() => evaluate(input, state, initial.result.findings)).toThrow("dispositions");
  const again = evaluate({ ...input, prior: [{ id: "one", status: "still-open", evidence: "same issue" }] }, state, initial.result.findings);
  expect(again.stalled).toBe(true);
  expect(() => nextStage([first, { ...first, ...again, stage: "A2" }], state.hash, true)).toThrow("stalled");
  expect(() => nextStage([{ ...first, stage: "A3" }], state.hash, true)).toThrow("budget");
  expect(() => nextStage([{ ...first, verdict: "NOT-READY" }], state.hash, true)).toThrow("NOT-READY");
  expect(nextStage([{ ...first, verdict: "READY" }], "changed", true)).toBe("A2");
  expect(nextStage([], state.hash, false)).toBe("R1");
});

test("a private draft refuses drift and concurrent publication, validates history and links the old path", () => {
  const storage = join(target, ".git", "reviews");
  const { gh, pull } = github();
  const args = ["--pr", "7", "--target", target];
  const run = (...cli: string[]) => main(cli, gh, storage);
  const first = run("preflight", ...args);
  const second = run("preflight", ...args);
  if (!("findings" in first && "findings" in second)) throw new Error("missing draft");
  writeFileSync(first.findings, JSON.stringify({ ...draft, snapshot: first.hash, findings: [{ ...issue("a"), file: "docs/old.md" }] }));
  const finish = (file: string) => run("finalize", "--findings", file);
  pull.body = "revised";
  expect(() => finish(first.findings)).toThrow("drifted");
  pull.body = "A change";
  expect(finish(first.findings)).toMatchObject({ stage: "R1", verdict: "FIX-AND-RERUN" });
  expect(() => finish(second.findings)).toThrow("history changed");
  const report = readFileSync(join(first.findings, "../report.md"), "utf8");
  expect(report).toContain(first.mergeBase + "/docs/old.md#L1");
  expect(report).toContain("/actions/runs/42");
  expect(run("history", ...args, "--bounded")).toEqual([]);
  writeFileSync(join(storage, "pr-7", "R000001.json"), "{}");
  expect(() => run("history", ...args)).toThrow();
});
