import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";

const root = resolve(import.meta.dir, "..");
const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const pin = (repo: string, directory: string) => z.object({
  repo: z.literal(repo), directory: z.literal(directory),
  commit: z.string().regex(/^[a-f0-9]{40}$/), digest: z.string().regex(/^[a-f0-9]{64}$/),
});
const sources = z.tuple([pin("actionbook/rust-skills", "rust-router"), pin("leonardomso/rust-skills", "rust-skills")]);
type Pin = z.infer<typeof sources>[number];
const pins = (base: string) => sources.parse(JSON.parse(readFileSync(join(base, "docs/review/rust-skills.json"), "utf8")));

// Check every directory component before reading either local or freshly restored Markdown.
function guide(base: string, pin: Pin, upstream = false) {
  const catalog = pin.directory === "rust-skills";
  const folders = upstream ? (catalog ? [] : ["skills", "rust-router"]) : [".agents", "skills", pin.directory];
  const stat = (file: string) => lstatSync(file, { throwIfNoEntry: false });
  let dir = base;
  for (const part of folders) {
    dir = join(dir, part);
    if (stat(dir)?.isDirectory() === false) throw new Error("Unsafe guide directory " + dir);
  }
  const rules = join(dir, "rules");
  const ruleDir = catalog ? stat(rules) : undefined;
  if (ruleDir && !ruleDir.isDirectory()) throw new Error("Unsafe rules directory " + rules);
  const names = ruleDir ? readdirSync(rules).filter(n => n.endsWith(".md")).sort() : [];
  const files = new Map<string, Buffer>();
  for (const name of ["SKILL.md", ...names.map(n => "rules/" + n)]) {
    const file = join(dir, name);
    const info = stat(file);
    if (!info) continue;
    if (!info.isFile()) throw new Error("Expected a regular file at " + file);
    files.set(name, readFileSync(file));
  }
  const digest = sha([...files].map(([name, bytes]) => sha(bytes) + "  " + name + "\n").join(""));
  return { dir, files, verified: digest === pin.digest && files.has("SKILL.md") && (!catalog || names.length > 0) };
}

export function rustSkills(checkout = root) {
  return pins(checkout).map(pin => {
    let verified = false;
    try { verified = guide(checkout, pin).verified; } catch { /* Unsafe or unreadable guides fail closed. */ }
    return { repo: pin.repo, commit: pin.commit, verified, repair: verified ? undefined : "Run bun run scripts/review.ts install-skills" };
  });
}

function download(pin: Pin, url: string) {
  const dir = mkdtempSync(join(tmpdir(), "cx-guide-"));
  try {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", timeout: 90000,
      env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, HOME: dir, GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: devNull, GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: url.startsWith("https:") ? "https" : "file" } });
    git("init", "--quiet", "--template=");
    git("fetch", "--quiet", "--no-tags", "--depth=1", "--no-recurse-submodules", url, pin.commit);
    if (git("rev-parse", "FETCH_HEAD^{commit}").trim() !== pin.commit) throw new Error("Wrong revision of " + pin.repo);
    const paths = pin.directory === "rust-router" ? ["skills/rust-router/SKILL.md"] : ["SKILL.md", ":(glob)rules/*.md"];
    git("restore", "--source=" + pin.commit, "--worktree", "--", ...paths);
    return guide(dir, pin, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export function installSkills(checkout = root, source = (pin: Pin) => "https://github.com/" + pin.repo + ".git") {
  const guides = pins(checkout).map(pin => {
    const local = guide(checkout, pin);
    const expected = local.verified ? local : download(pin, source(pin));
    if (!expected.verified) throw new Error("Guide digest mismatch for " + pin.repo);
    return { pin, files: expected.files };
  });
  // Local files may have changed during the fetch. Check both guides before writing either.
  const missing = new Map<string, Buffer>();
  for (const { pin, files } of guides) {
    const local = guide(checkout, pin);
    for (const [name, bytes] of local.files) {
      if (!files.get(name)?.equals(bytes)) throw new Error("Move aside conflicting " + pin.directory + "/" + name);
    }
    for (const [name, bytes] of files) if (!local.files.has(name)) missing.set(join(local.dir, name), bytes);
  }
  for (const [file, bytes] of missing) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, bytes, { flag: "wx", mode: 0o600 });
  }
  const result = rustSkills(checkout);
  if (result.some(skill => !skill.verified)) throw new Error("Installed guides failed verification");
  return result;
}
