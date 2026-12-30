// Only install-skills may fetch or write. Reviews verify the trusted checkout offline.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";

const root = resolve(import.meta.dir, "..");
const sources = [
  { repo: "actionbook/rust-skills", directory: "rust-router", prefix: "skills/rust-router/" },
  { repo: "leonardomso/rust-skills", directory: "rust-skills", prefix: "" },
];
function pins(checkout: string) {
  const file = join(checkout, "docs/review/rust-skills.json");
  const entries = z.array(z.object({
    repo: z.string(), directory: z.string(), commit: z.string().regex(/^[a-f0-9]{40}$/),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
  })).length(2).parse(JSON.parse(readFileSync(file, "utf8")));
  return sources.map(source => {
    const pin = entries.find(p => p.repo === source.repo && p.directory === source.directory);
    if (!pin) throw new Error("Missing pin for " + source.repo);
    return { ...source, ...pin };
  });
}
type Pin = ReturnType<typeof pins>[number];
type Files = Map<string, Buffer>;
const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const rule = /^rules\/[a-z0-9][a-z0-9_-]*\.md$/;
const repair = "Run bun run scripts/review.ts install-skills";

function verified(pin: Pin, files: Files) {
  if (!files.has("SKILL.md") || (!pin.prefix && files.size < 2)) return false;
  const records = [...files.keys()].sort().map(path => sha(files.get(path)!) + "  " + path + "\n");
  return sha(records.join("")) === pin.digest;
}

function local(checkout: string, pin: Pin) {
  const files: Files = new Map();
  let dir = checkout;
  for (const part of [".agents", "skills", pin.directory]) {
    dir = join(dir, part);
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (!stat) return files;
    if (!stat.isDirectory()) throw new Error("Expected a real directory at " + dir);
  }
  function load(path: string) {
    const file = join(dir, path);
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return;
    if (!stat.isFile()) throw new Error("Expected a regular file at " + file);
    files.set(path, readFileSync(file));
  }
  load("SKILL.md");
  if (!pin.prefix) {
    const rules = join(dir, "rules");
    const stat = lstatSync(rules, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) throw new Error("Expected a real directory at " + rules);
    if (stat) for (const name of readdirSync(rules)) if (name.endsWith(".md")) load("rules/" + name);
  }
  return files;
}

export function rustSkills(checkout = root) {
  return pins(checkout).map(pin => {
    let ok = false;
    try { ok = verified(pin, local(checkout, pin)); }
    catch { /* A missing or unsafe guide cannot count as review evidence. */ }
    return { repo: pin.repo, commit: pin.commit, verified: ok, repair: ok ? undefined : repair };
  });
}

function isolatedGit(dir: string) {
  const env = { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, HOME: dir, GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
    GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "https" };
  return (args: string[], input?: string) => execFileSync("git", ["--no-replace-objects", ...args], {
    cwd: dir, input, env, timeout: 90000, maxBuffer: 8 * 1024 * 1024,
  });
}

// Inspect mode and path before reading any bytes. No checkout, hooks, filters or archive extraction.
export function readGuide(dir: string, pin: Pin): Files {
  const git = isolatedGit(dir);
  if (git(["rev-parse", "--verify", "FETCH_HEAD^{commit}"]).toString().trim() !== pin.commit) {
    throw new Error("Fetched the wrong revision of " + pin.repo);
  }
  const paths = pin.prefix ? [pin.prefix + "SKILL.md"] : ["SKILL.md", "rules"];
  const tree = git(["ls-tree", "-rz", pin.commit, "--", ...paths]).toString().split("\0").filter(Boolean);
  const blobs = new Map<string, string>();
  for (const entry of tree) {
    const tab = entry.indexOf("\t");
    const path = entry.slice(tab + 1 + pin.prefix.length);
    if (path !== "SKILL.md" && !rule.test(path)) continue;
    const blob = /^100644 blob ([a-f0-9]{40})$/.exec(entry.slice(0, tab))?.[1];
    if (!blob || blobs.has(path)) throw new Error("Unsafe guide entry " + path);
    blobs.set(path, blob);
  }
  const bytes = git(["cat-file", "--batch"], [...blobs.values()].join("\n") + "\n");
  const files: Files = new Map();
  let offset = 0;
  for (const [path, hash] of blobs) {
    const start = bytes.indexOf(10, offset) + 1;
    const [id, type, size] = bytes.toString("ascii", offset, start - 1).split(" ");
    if (id !== hash || type !== "blob") throw new Error("Invalid Git object for " + path);
    files.set(path, bytes.subarray(start, start + Number(size)));
    offset = start + Number(size) + 1;
  }
  return files;
}

function download(pin: Pin): Files {
  const dir = mkdtempSync(join(tmpdir(), "cx-guide-"));
  try {
    const git = isolatedGit(dir);
    git(["init", "--bare", "--quiet", "--template="]);
    git(["fetch", "--quiet", "--no-tags", "--depth=1", "--no-recurse-submodules",
      "https://github.com/" + pin.repo + ".git", pin.commit]);
    return readGuide(dir, pin);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export function installSkills(checkout = root, fetch = download) {
  // Validate both packages and all existing files before publishing any missing file.
  const pending = pins(checkout).flatMap(pin => {
    const existing = local(checkout, pin);
    if (verified(pin, existing)) return [];
    const files = fetch(pin);
    if (!verified(pin, files)) throw new Error("Guide digest mismatch for " + pin.repo);
    for (const [path, bytes] of existing) {
      if (!files.get(path)?.equals(bytes)) throw new Error("Move aside conflicting " + pin.directory + "/" + path + " and retry");
    }
    return [{ pin, files }];
  });
  for (const { pin, files } of pending) {
    const existing = local(checkout, pin); // Recheck parent directories after network I/O.
    const dir = join(checkout, ".agents", "skills", pin.directory);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!pin.prefix) mkdirSync(join(dir, "rules"), { recursive: true, mode: 0o700 });
    for (const [path, bytes] of files) {
      if (!existing.has(path)) writeFileSync(join(dir, path), bytes, { flag: "wx", mode: 0o600 });
    }
  }
  return rustSkills(checkout);
}
