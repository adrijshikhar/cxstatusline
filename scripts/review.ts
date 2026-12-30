// Run from trusted tooling. Only inspect Git objects and GitHub metadata in the target.
// Never source the target's scripts, load its dependencies, or write to its checkout.
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { installSkills, rustSkills } from "./review-skills";
import { dirname, join, resolve } from "node:path";
import { devNull } from "node:os";
import { parseArgs } from "node:util";
import { z } from "zod";
import { execGh, ghJson, type GhRunner } from "./gh";

const repo = "adrijshikhar/cxstatusline";
const root = resolve(import.meta.dir, "..");
const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const write = (path: string, data: unknown) => writeFileSync(path,
  typeof data === "string" ? data : JSON.stringify(data, null, 2) + "\n", { flag: "wx", mode: 0o600 });
function requireThat(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
// Only the tooling checkout supplies Git's working directory and configuration.
export function repository(trusted = root) {
  const run = (...args: string[]) => execFileSync("git", [
    "--no-optional-locks", "--no-replace-objects", "--no-pager",
    "-c", "core.hooksPath=" + devNull, "-c", "core.fsmonitor=false", "-c", "credential.helper=", ...args,
  ], {
    cwd: trusted, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 30000,
    env: {
      PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT,
      GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: devNull, GIT_ATTR_NOSYSTEM: "1",
      GIT_ALLOW_PROTOCOL: "", GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1",
    },
  }).replace(/\n$/, "");
  const common = realpathSync(run("rev-parse", "--path-format=absolute", "--git-common-dir"));
  function worktree(target: string) {
    const path = realpathSync(target);
    const matches = run("worktree", "list", "--porcelain", "-z").split("\0\0")
      .map(record => record.split("\0")).filter(fields => fields[0] === "worktree " + path);
    const fields = matches[0] ?? [];
    const head = fields.find(f => f.startsWith("HEAD "))?.slice(5);
    const branch = fields.find(f => f.startsWith("branch refs/heads/"))?.slice("branch refs/heads/".length);
    requireThat(matches.length === 1 && head && /^[a-f0-9]{40}$/.test(head) && !/^0+$/.test(head) && branch &&
      !fields.some(f => f.startsWith("prunable")), "Expected a registered worktree on a local branch");

    // Stale registrations can outlive the checkout or even point at a different clone.
    const marker = join(path, ".git");
    if (marker !== common) {
      const stat = lstatSync(marker);
      requireThat(stat.isFile() && stat.size < 8192, "Invalid worktree marker");
      const pointer = /^gitdir: (.+)\r?\n?$/.exec(readFileSync(marker, "utf8"))?.[1];
      const admin = resolve(path, pointer ?? "");
      requireThat(pointer && dirname(admin) === join(common, "worktrees") && realpathSync(admin) === admin &&
        resolve(admin, readFileSync(join(admin, "gitdir"), "utf8").replace(/\r?\n$/, "")) === marker,
        "Stale worktree registration");
    }
    return { branch, head };
  }
  return { run, worktree, storage: join(common, "cxstatusline-review") };
}
type Repository = ReturnType<typeof repository>;

const routes = {
  docs: /(^docs\/|^website\/src\/content\/|\.mdx?$|llms\.txt$)/,
  website: /^(website|src\/(widgets|tui))\//,
  rust: /(^rust\/|\.rs$|(^|\/)(Cargo\.(toml|lock)|rust-toolchain.*)$)/,
  native: /^(rust\/|src\/paths\.ts|(?:src|test)\/(native|live|codex|legacy|commands)\/)|provider-parity|native-footer/,
  packaging: /^(package\.json|bun\.lock|scripts\/|website\/public\/install\.sh|licenses\/)|publish\.yml|native-package|release-please/,
  ci: /^(\.github\/|\.githooks\/|scripts\/release)/,
  tests: /(^|\/)(test|tests)\/|\.(test|spec)\./,
  core: /^src\//,
  review: /^(AGENTS\.md|\.agents\/|docs\/(?:review|pr-review)|\.github\/workflows\/rust-skills-drift|scripts\/review|test\/review)/,
};
export function areas(files: string[]) {
  return Object.entries(routes).filter(([, re]) => files.some(f => re.test(f))).map(([area]) => area);
}

const pinsPath = join(root, "docs/review/rust-skills.json");
const coreJobs = ["node (22)", "node (26)", "check", "Blood Browser editor"];
const nativeJobs = [
  "website", "native / package",
  ...["ubuntu-24.04", "macos-15", "windows-2025"].map(os => "native / compare (" + os + ")"),
  ...["windows-2025, win32-x64, x86_64-pc-windows-msvc", "macos-15, darwin-x64, x86_64-apple-darwin",
    "macos-15, darwin-arm64, aarch64-apple-darwin", "ubuntu-24.04, linux-x64, x86_64-unknown-linux-musl",
    "ubuntu-24.04-arm, linux-arm64, aarch64-unknown-linux-musl"].map(row => "native / binaries / native (" + row + ")"),
];
type Ref = { sha: string; ref: string };
type Pull = { number: number; head: Ref; base: Ref };
type Job = { name: string; status: string; conclusion: string | null; head_sha: string };
const api = <T>(gh: GhRunner, path: string) => ghJson<T>(gh, ["api", "--method", "GET", "repos/" + repo + "/" + path]);
type Run = { id: number; head_sha: string; event: string; path: string; pull_requests: Pull[]; status: string; conclusion: string };
export function checks(gh: GhRunner, head: string, base: string, pr: number | undefined, native: boolean) {
  const required = native ? [...coreJobs, ...nativeJobs] : coreJobs;
  const run = api<{ workflow_runs: Run[] }>(gh, `actions/workflows/ci.yml/runs?event=pull_request&head_sha=${head}&per_page=1`).workflow_runs[0];
  if (!run || run.head_sha !== head || run.event !== "pull_request" || run.path !== ".github/workflows/ci.yml" ||
    !Number.isSafeInteger(run.id) || !run.pull_requests.some(p => (!pr || p.number === pr) && p.head.sha === head && p.base.sha === base)) {
    return { status: "unverified", missing: required };
  }
  const { jobs, total_count }: { jobs: Job[]; total_count: number } = api(gh, `actions/runs/${run.id}/jobs?per_page=100`);
  const missing = required.filter(name => jobs.filter(j => j.name === name).length !== 1);
  const incomplete = missing.length || jobs.length !== total_count || run.status !== "completed" ||
    !["success", "failure"].includes(run.conclusion) || jobs.some(j => j.head_sha !== head || j.status !== "completed" ||
      !["success", "failure"].includes(j.conclusion ?? ""));
  const failed = jobs.filter(j => j.conclusion === "failure").map(j => j.name);
  return {
    status: incomplete ? "unverified" : failed.length || run.conclusion === "failure" ? "fail" : "pass",
    run: run.id, missing, failed, jobs: jobs.map(({ name, conclusion }) => ({ name, conclusion }))
  };
}

type Options = { target: string; pr?: number; base?: string; head?: string; bounded: boolean };
export function inspect(options: Options, gh: GhRunner = execGh, db = repository()) {
  const { target, pr } = options;
  const { run, worktree } = db;
  const { branch, head } = worktree(target);
  const rev = (name: string) => run("rev-parse", "--verify", "--end-of-options",
    name.replace(/^HEAD(?=$|[~^])/, head) + "^{commit}");
  requireThat(head === rev(options.head ?? "HEAD"), "Target checkout does not match requested head");
  const pull = pr ? api<Pull & { state: string; title: string; body: string | null; draft: boolean }>(gh, "pulls/" + pr) : undefined;
  if (pull) {
    requireThat(pull.number === pr && pull.state === "open" && pull.base.ref === "main" &&
      pull.head.ref === branch && pull.head.sha === head, "PR state, branch or head mismatch");
  }
  const base = rev(options.base ?? "refs/remotes/origin/main");
  requireThat(!pr || pull?.base.sha === base, "Base differs from GitHub. Refresh origin/main separately.");
  const mergeBase = run("merge-base", "--all", base, head);
  requireThat(/^[0-9a-f]{40}$/.test(mergeBase), "Expected a unique merge base");
  const tokens = run("diff", "--no-ext-diff", "--no-textconv", "--name-status", "-z", "--find-renames", mergeBase, head, "--").split("\0");
  const files = new Set<string>();
  const changes = [];
  for (let i = 0; i < tokens.length - 1;) {
    const status = tokens[i++]!;
    const paths = tokens.slice(i, i + (status.startsWith("R") ? 2 : 1));
    i += paths.length;
    for (const file of paths) files.add(file);
    changes.push({ status, paths });
  }
  requireThat(files.size > 0, "No changes to review");
  const affected = areas([...files]);
  const native = affected.includes("rust") || run("ls-tree", "--name-only", head, "rust") !== "";
  const policy = sha([import.meta.path, pinsPath, ...["AGENTS.md", "scripts/review-skills.ts", "scripts/gh.ts", "scripts/redact.ts",
    "docs/pr-review.md", ".agents/skills/pr-review/SKILL.md", ".github/workflows/rust-skills-drift.yml"]
    .map(path => join(root, path))].map(path => sha(readFileSync(path))).join(""));
  let ci: ReturnType<typeof checks>;
  try { ci = checks(gh, head, base, pr, native); }
  catch { ci = { status: "unverified", missing: ["GitHub Actions evidence unavailable"] }; }
  const latest = worktree(target);
  requireThat(latest.head === head && latest.branch === branch && rev(options.base ?? "refs/remotes/origin/main") === base, "Target changed during preflight");
  const snapshot = {
    options, branch, base, mergeBase, head, policy, areas: affected, changes,
    pr: pull && { title: pull.title, bodyHash: sha(pull.body ?? ""), draft: pull.draft }
  };
  return {
    snapshot, hash: sha(JSON.stringify(snapshot)), files,
    skills: affected.includes("rust") ? rustSkills() : [], ci
  };
}

const text = z.string().trim().min(1);
const gate = z.strictObject({ status: z.enum(["pass", "fail", "unverified"]), evidence: text, finding: text.optional() });
const lenses = z.strictObject({ spec: text, contracts: text, tests: text, conventions: text, hygiene: text });
const finding = z.strictObject({
  id: text, severity: z.enum(["BLOCKING", "MAJOR", "MINOR"]), file: z.string().min(1),
  line: z.number().int().positive(), evidence: text, action: text,
});
const review = z.strictObject({
  snapshot: text, coverage: z.enum(["full", "partial"]), lenses, G1: gate, G2: gate,
  findings: z.array(finding), prior: z.array(z.strictObject({
    id: text, status: z.enum(["resolved", "still-open", "invalidated", "superseded"]), evidence: text,
  })),
});
type Review = z.infer<typeof review>;
type Finding = Review["findings"][number];
type Inspection = ReturnType<typeof inspect>;
const serious = (f: Finding) => f.severity !== "MINOR";
export function evaluate(input: unknown, state: Inspection, previous: Finding[] = [], older: Finding[] = []) {
  const result = review.parse(input);
  const { findings, prior, G1, G2 } = result;
  requireThat(result.snapshot === state.hash, "Findings are for a different snapshot");
  const ids = new Set(findings.map(f => f.id));
  requireThat(ids.size === findings.length, "Duplicate finding ID");
  const anchors = findings.map(f => JSON.stringify([f.file, f.line, f.action.toLowerCase().replace(/\s+/g, " ")]));
  requireThat(new Set(anchors).size === anchors.length, "Duplicate finding");
  for (const f of findings) requireThat(state.files.has(f.file), "Finding outside diff: " + f.file);
  requireThat(prior.length === previous.length && previous.every(f =>
    prior.some(d => d.id === f.id && (d.status === "still-open") === ids.has(f.id))), "Inconsistent prior dispositions");

  const gates = [G1, G2];
  for (const g of gates) if (g.finding) {
    requireThat(g.status === "fail" && findings.some(f => f.id === g.finding && serious(f)), "Invalid gate finding");
  }
  const failures = Number(G1.status === "fail" && !G1.finding) +
    Number((G2.status === "fail" || state.ci.status === "fail") && !G2.finding);
  const unknown = result.coverage === "partial" || state.skills.some(s => !s.verified) ||
    state.ci.status === "unverified" || gates.some(g => g.status === "unverified");
  const blocking = findings.filter(f => f.severity === "BLOCKING").length;
  const major = findings.filter(f => f.severity === "MAJOR").length;
  const minor = findings.length - blocking - major;
  const raw = Math.max(0, 10 - 4 * blocking - 2 * (major + failures) - 0.5 * minor);
  const score = Math.min(raw, blocking ? 4 : major || failures || unknown ? 7 : 10);
  const verdict = blocking || major >= 3 ? "NOT-READY" : unknown ? "UNVERIFIED" :
    failures || major || score < 9 ? "FIX-AND-RERUN" : "READY";
  const open = previous.filter(serious);
  const current = findings.filter(serious);
  const stalled = (current.length >= open.length && open.some(f => ids.has(f.id))) ||
    current.some(f => older.some(old => old.id === f.id) && !previous.some(old => old.id === f.id));
  return { verdict, score, stalled, blocking, major, minor, failures, result };
}

type Entry = ReturnType<typeof evaluate> & { stage: string; hash: string; head: string; run: string };
export function nextStage(history: Entry[], hash: string, bounded: boolean) {
  if (!bounded) return "R" + (history.length + 1);
  const last = history.at(-1);
  if (!last) return "A1";
  if (last.verdict === "UNVERIFIED" && last.hash === hash) return last.stage;
  requireThat(last.verdict !== "NOT-READY", "Stopped after NOT-READY");
  requireThat(last.verdict !== "FIX-AND-RERUN" || !last.stalled, "Stopped after stalled corrections");
  requireThat(last.stage !== "A3", "Correction budget exhausted");
  return last.stage === "A1" ? "A2" : "A3";
}

function scope(options: Options, db: Repository, branch = db.worktree(options.target).branch) {
  const key = options.pr ? "pr-" + options.pr : "branch-" + sha("refs/heads/" + branch);
  return join(db.storage, key);
}
function history(dir: string, bounded: boolean): Entry[] {
  const prefix = bounded ? "A" : "R";
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(f => f.startsWith(prefix)).sort().map((file, index) => {
    requireThat(file === slot(prefix, index), "Missing history entry");
    const entry = z.object({
      hash: text, head: text, run: text, stage: z.string().regex(/^(A[123]|R[1-9][0-9]*)$/),
      score: z.number().min(0).max(10), stalled: z.boolean(), blocking: z.number(), major: z.number(), minor: z.number(), failures: z.number(),
      verdict: z.enum(["READY", "NOT-READY", "UNVERIFIED", "FIX-AND-RERUN"]), result: review
    }).parse(read(join(dir, file)));
    requireThat(entry.hash === entry.result.snapshot && entry.stage.startsWith(prefix), "Corrupt review history");
    return entry;
  });
}
const slot = (prefix: string, index: number) => prefix + String(index + 1).padStart(6, "0") + ".json";
const summary = ({ stage, head, verdict, score, run }: Entry) => ({ stage, head, verdict, score, run });

function preflight(options: Options, gh: GhRunner, db: Repository) {
  const state = inspect(options, gh, db);
  const dir = scope(options, db, state.snapshot.branch);
  const records = history(dir, options.bounded);
  const stage = nextStage(records, state.hash, options.bounded);
  const previous = options.bounded ? records.at(-1)?.result.findings ?? [] : [];
  const run = join(dir, randomUUID());
  mkdirSync(run, { recursive: true, mode: 0o700 });
  const findings = join(run, "findings.json");
  const blank = { status: "unverified", evidence: "" };
  write(join(run, "snapshot.json"), { stage, index: records.length, ...state.snapshot, hash: state.hash, ci: state.ci, skills: state.skills });
  write(findings, {
    snapshot: state.hash, coverage: "partial", lenses: { spec: "", contracts: "", tests: "", conventions: "", hygiene: "" },
    G1: blank, G2: blank, findings: [], prior: previous.map(({ id }) => ({ id, status: "", evidence: "" }))
  });
  return { stage, findings, previous, ...state.snapshot, hash: state.hash, ci: state.ci, skills: state.skills };
}

// Keep evidence on one line. Character references are literal text in Markdown,
// including inside link labels and the HTML details block.
function literal(value: string) {
  return value.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, c => "\\u{" + c.codePointAt(0)!.toString(16) + "}")
    .replace(/[&<>\\`*_\[\]()!#|~@:$]|(?<=www)\./gi, c => "&#" + c.charCodeAt(0) + ";");
}

function finalize(path: string, gh: GhRunner, db: Repository) {
  const run = dirname(realpathSync(path));
  requireThat(dirname(dirname(run)) === realpathSync(db.storage) && realpathSync(path) === join(run, "findings.json"),
    "Use the private findings.json created by preflight");
  const saved = read(join(run, "snapshot.json"));
  const options: Options = saved.options;
  requireThat(options.pr === undefined || (Number.isSafeInteger(options.pr) && options.pr > 0), "Invalid PR number");
  const dir = scope(options, db);
  requireThat(dirname(run) === realpathSync(dir), "Review scope changed");
  const records = history(dir, options.bounded);
  requireThat(records.length === saved.index && nextStage(records, saved.hash, options.bounded) === saved.stage,
    "Review history changed. Repeat preflight.");
  const state = inspect(options, gh, db);
  requireThat(saved.hash === state.hash, "INVALID: review snapshot drifted. Repeat preflight.");
  const previous = options.bounded ? records.at(-1)?.result.findings ?? [] : [];
  const older = options.bounded ? records.slice(0, -1).flatMap(r => r.result.findings) : [];
  const result = evaluate(read(path), state, previous, older);
  const entry = { stage: String(saved.stage), hash: state.hash, head: state.snapshot.head, run, ...result, ci: state.ci, skills: state.skills };
  const stop = options.bounded && (entry.stage === "A3" || entry.stalled);
  const nextAction = entry.verdict === "READY" ? "ready" : entry.verdict === "UNVERIFIED" ? "retry-unverified" :
    entry.verdict === "NOT-READY" || stop ? "stop" : "fix-and-rerun";
  const overview = {
    ready: "The gates passed. This recommendation is advisory.",
    "retry-unverified": "Verification is incomplete. Collect missing evidence and repeat preflight.",
    stop: "Stop here and review the remaining problems before continuing.",
    "fix-and-rerun": "Address the findings or failed gates, then review the revised change.",
  };
  const url = "https://github.com/" + repo;
  const { snapshot, ci } = state;
  const { G1, G2, lenses, findings, coverage, prior } = entry.result;
  const report = [
    `# ${options.pr ? "PR #" + options.pr : literal(snapshot.branch)} · ${entry.stage} · ${entry.verdict} · ${entry.score}/10`,
    "", overview[nextAction], "", "## Findings", "",
    ...findings.map(f => {
      const removed = snapshot.changes.some(c => c.paths[0] === f.file && /^[DR]/.test(c.status));
      const path = f.file.split("/").map(part => encodeURIComponent(part).replace(/[()]/g, c => c === "(" ? "%28" : "%29")).join("/");
      const anchor = `${url}/blob/${removed ? snapshot.mergeBase : entry.head}/${path}#L${f.line}`;
      return `- ${literal(f.id)} · ${f.severity} · [${literal(f.file)}:${f.line}](${anchor}) — ${literal(f.evidence)} · ${literal(f.action)}`;
    }),
    ...(!findings.length ? ["No defects recorded."] : []),
    "", "## Verification", "", ...[G1, G2].map((g, i) => `- G${i + 1} (${g.status}) ${literal(g.evidence)}`),
    "", "<details><summary>Evidence</summary>", "",
    `Base ${snapshot.base}, merge base ${snapshot.mergeBase}, head ${entry.head}.`,
    "", "Coverage " + coverage + ". Areas " + snapshot.areas.join(", ") + ".",
    "", ci.run ? `[CI run ${ci.run}](${url}/actions/runs/${ci.run}) · ${ci.status}` : "Matching CI run unavailable.",
    ...ci.missing.map(name => "- Missing " + literal(name)),
    ...(ci.jobs ?? []).map(job => `- ${literal(job.name)} · ${literal(job.conclusion ?? "pending")}`),
    "", ...entry.skills.map(s => `- ${literal(s.repo)} @ ${literal(s.commit)} · ${s.verified ? "verified" : "unavailable or mismatched. " + literal(s.repair ?? "")}`),
    "", ...Object.entries(lenses).map(([name, note]) => `- **${name}** ${literal(note)}`),
    "", ...prior.map(d => `- ${literal(d.id)} (${d.status}) ${literal(d.evidence)}`), "", "</details>", "",
  ];
  write(join(run, "report.md"), report.join("\n"));
  const outcome = join(run, "outcome.json");
  write(outcome, { ...entry, nextAction });
  // Publish once. A concurrent finalization cannot overwrite or skip a stage.
  linkSync(outcome, join(dir, slot(entry.stage[0]!, records.length)));
  return { ...summary(entry), nextAction, stalled: entry.stalled, outcome, ci: entry.ci, skills: entry.skills };
}

export function main(args: string[], gh: GhRunner = execGh, db = repository()) {
  const { positionals, values } = parseArgs({
    args, allowPositionals: true, options: {
      target: { type: "string" }, pr: { type: "string" }, base: { type: "string" }, head: { type: "string" },
      bounded: { type: "boolean" }, findings: { type: "string" },
    }
  });
  const [cmd] = positionals;
  requireThat(positionals.length === 1, "Expected install-skills, preflight, history or finalize");
  if (cmd === "install-skills") {
    requireThat(!Object.keys(values).length, "install-skills accepts no target or flags");
    return { skills: installSkills() };
  }
  if (cmd === "finalize") {
    requireThat(values.findings && Object.keys(values).length === 1, "Use finalize --findings <path>");
    return finalize(values.findings, gh, db);
  }
  requireThat((cmd === "preflight" || cmd === "history") && !values.findings &&
    (values.pr ? /^[1-9]\d*$/.test(values.pr) && Number.isSafeInteger(+values.pr) && !values.base && !values.head
      : values.base && values.pr === undefined), "Use preflight|history [--target path] (--pr N | --base ref [--head ref]) [--bounded]");
  const options = {
    target: realpathSync(values.target ?? process.cwd()), pr: values.pr ? Number(values.pr) : undefined,
    base: values.base, head: values.head, bounded: values.bounded ?? false
  };
  return cmd === "history" ? history(scope(options, db), options.bounded).map(summary) : preflight(options, gh, db);
}

if (import.meta.main) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)), null, 2)); }
  catch (e) {
    console.error(JSON.stringify({ verdict: "INVALID", score: null, reason: e instanceof Error ? e.message : String(e) }));
    process.exitCode = 2;
  }
}
