import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installSkills, rustSkills } from "../scripts/review-skills";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
test("only reviewed Markdown reaches the private checkout, with offline repeat and safe repair", () => {
  const dir = mkdtempSync(join(tmpdir(), "cx-skill-test-"));
  const git = (...args: string[]) => execFileSync("git", ["-C", dir, "-c", "core.hooksPath=disabled",
    "-c", "core.autocrlf=false", "-c", "commit.gpgSign=false", "-c", "user.name=fixture",
    "-c", "user.email=test@example.invalid", ...args], { encoding: "utf8" }).trim();
  try {
    git("init", "-q", "--template=");
    for (const name of ["skills/rust-router", "rules", "docs/review"]) mkdirSync(join(dir, name), { recursive: true });
    writeFileSync(join(dir, "skills/rust-router/SKILL.md"), "router");
    writeFileSync(join(dir, "SKILL.md"), "guide");
    writeFileSync(join(dir, "rules/example.md"), "example");
    writeFileSync(join(dir, "rules/ignored.js"), "throw new Error()");
    git("add", "."); git("commit", "-qm", "fixture");
    const commit = git("rev-parse", "HEAD");
    const pins = [
      { repo: "actionbook/rust-skills", directory: "rust-router", commit, digest: sha(sha("router") + "  SKILL.md\n") },
      { repo: "leonardomso/rust-skills", directory: "rust-skills", commit,
        digest: sha(sha("guide") + "  SKILL.md\n" + sha("example") + "  rules/example.md\n") },
    ];
    const local = join(dir, ".review/rust-guides");
    const rule = join(local, "rust-skills/rules/example.md");
    const manifest = join(dir, "docs/review/rust-skills.json");
    const fetched: string[] = [];
    const install = () => installSkills(dir, p => { fetched.push(p.directory); return dir; });
    writeFileSync(manifest, JSON.stringify([pins[0], { ...pins[1], directory: "../elsewhere" }]));
    expect(install).toThrow();
    expect(fetched).toHaveLength(0);
    writeFileSync(manifest, JSON.stringify([pins[0], { ...pins[1], digest: "0".repeat(64) }]));
    expect(install).toThrow("digest");
    expect(existsSync(local)).toBe(false);
    writeFileSync(manifest, JSON.stringify(pins));
    fetched.length = 0;
    expect(rustSkills(dir).every(p => !p.verified && p.repair?.includes("install-skills"))).toBe(true);
    const router = join(local, "rust-router/SKILL.md");
    expect(() => installSkills(dir, p => {
      if (p.directory === "rust-skills") {
        mkdirSync(join(local, "rust-router"), { recursive: true });
        writeFileSync(router, "concurrent edit");
      }
      return dir;
    })).toThrow("conflicting");
    expect(readFileSync(router, "utf8")).toBe("concurrent edit");
    expect(existsSync(rule)).toBe(false);
    rmSync(router);
    expect(install().every(p => p.verified)).toBe(true);
    expect(existsSync(join(dir, ".agents"))).toBe(false);
    expect(readdirSync(join(local, "rust-skills/rules"))).toEqual(["example.md"]);
    expect(readdirSync(join(local, "rust-router"))).toEqual(["SKILL.md"]);
    install();
    expect(fetched).toHaveLength(2);
    for (const pin of pins) {
      const legacy = join(dir, ".agents/skills", pin.directory);
      mkdirSync(legacy, { recursive: true });
      const entry = join(legacy, "SKILL.md");
      writeFileSync(entry, "local edits");
      expect(rustSkills(dir).every(s => !s.verified && s.repair?.includes("outside discovery"))).toBe(true);
      expect(install).toThrow("outside discovery");
      expect(readFileSync(entry, "utf8")).toBe("local edits");
      rmSync(entry);
    }
    expect(install().every(p => p.verified)).toBe(true);
    expect(fetched).toHaveLength(2);
    rmSync(rule);
    writeFileSync(join(local, "rust-skills/note"), "personal");
    install();
    expect(fetched).toEqual(["rust-router", "rust-skills", "rust-skills"]);
    expect(readFileSync(rule, "utf8")).toBe("example");
    expect(readFileSync(join(local, "rust-skills/note"), "utf8")).toBe("personal");
    const extra = join(local, "rust-skills/rules/extra.md");
    writeFileSync(extra, "unrecognized");
    expect(install).toThrow("conflicting");
    expect(readFileSync(extra, "utf8")).toBe("unrecognized");
    rmSync(extra);
    writeFileSync(rule, "edited");
    expect(rustSkills(dir)[1]!.verified).toBe(false);
    expect(install).toThrow("conflicting");
    expect(readFileSync(rule, "utf8")).toBe("edited");
    rmSync(rule);
    symlinkSync(join(dir, "rules/example.md"), rule);
    expect(rustSkills(dir)[1]!.verified).toBe(false);
    expect(install).toThrow("regular file");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("repository ignore rules cover the two local guides", () => {
  const files = [".review/rust-guides/rust-router/SKILL.md", ".review/rust-guides/rust-skills/SKILL.md",
    ".review/rust-guides/rust-skills/rules/example.md", ".agents/skills/rust-router/SKILL.md", ".agents/skills/rust-skills/SKILL.md"];
  const git = (...args: string[]) => execFileSync("git", args,
    { cwd: join(import.meta.dir, ".."), encoding: "utf8" }).trim();
  expect(git("check-ignore", "--", ...files).split("\n")).toEqual(files);
  expect(git("ls-files", "--", ".review", ".agents")).toBe(".agents/skills/pr-review/SKILL.md");
});
