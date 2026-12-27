import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildBundles } from "../scripts/bundles";
import { assertPackageFiles, assertProviderAnswers } from "../scripts/check-package";
import { assertReleaseProvenance, sourceProvenance } from "../scripts/provenance";
import { SOURCE_COMMIT, VERSION } from "../src/version-info";
import pkg from "../package.json";
import { tmpEnv } from "./helpers";
import { hookEntry } from "./legacy/patched-build";

test("the published package holds dist, NOTICE and THIRD_PARTY_NOTICES.md and nothing about patches", () => {
  expect(pkg.files).toEqual(["dist/", "NOTICE", "THIRD_PARTY_NOTICES.md"]);
  const files = ["package.json", "README.md", "LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.md",
    "dist/cxstatusline.js", "dist/main.js", "dist/provider.js", "dist/THIRD_PARTY_LICENSES.txt"];
  expect(() => assertPackageFiles(files)).not.toThrow();
  expect(() => assertPackageFiles(files.filter(file => file !== "NOTICE"))).toThrow();
  for (const bundle of ["dist/main.js", "dist/provider.js"]) {
    expect(() => assertPackageFiles(files.filter(file => file !== bundle))).toThrow();
  }
  expect(() => assertPackageFiles([...files, ".env"])).toThrow();
  expect(() => assertPackageFiles([...files, "patches/manifest.json"])).toThrow();
});

test("a source run invents no provenance", () => {
  // Nothing is defined when the TypeScript runs straight from src/, so the constants must fall
  // back to "unknown", never to whatever git happens to say at runtime.
  expect(SOURCE_COMMIT).toBeNull();
  expect(VERSION).toMatch(/^\d+\.\d+\.\d+$/);
});

/**
 * The bundle under test, rebuilt from this checkout.
 * Always rebuilt, never reused: a `dist/` left over from an earlier commit carries that commit's
 * provenance, and the assertion below is precisely about which commit got stamped.
 */
function bundle(): string {
  const r = spawnSync("bun", ["run", "build"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`bun run build failed: ${r.stderr}`);
  return join(process.cwd(), "dist", "cxstatusline.js");
}

test("the packed CLI runs outside any git checkout and keeps its embedded provenance", () => {
  const dist = bundle();
  // A temp directory is not inside this (or any) checkout, so a bundle that resolved its commit at
  // runtime would come up empty here. The embedded constant must survive the move.
  const away = mkdtempSync(join(tmpdir(), "cxstatusline packed "));
  // As in the published package: Node 22.0 does not guess that a .js file is a module.
  writeFileSync(join(away, "package.json"), '{"type":"module"}');
  const copy = join(away, "cxstatusline.js");
  copyFileSync(dist, copy);
  copyFileSync(join(dist, "..", "main.js"), join(away, "main.js"));
  expect(spawnSync("git", ["rev-parse", "HEAD"], { cwd: away, encoding: "utf8" }).status).not.toBe(0);

  const r = spawnSync("node", [copy, "--version"], { cwd: away, encoding: "utf8" });
  expect(r.status).toBe(0);
  expect(r.stdout.trim()).toMatch(/^cxstatusline \d+\.\d+\.\d+$/);

  const head = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" });
  if (head.status === 0) expect(readFileSync(join(away, "main.js"), "utf8")).toContain(head.stdout.trim());
});

// The fallback to main.js answers too, so only its line on stderr gives a broken provider.js away.
test("the package check refuses a provider.js that does not load", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cxstatusline-package-provider-"));
  writeFileSync(join(dir, "package.json"), '{"type":"module"}');
  await buildBundles(dir, {});
  const cli = join(dir, "cxstatusline.js");
  const env = tmpEnv().env as NodeJS.ProcessEnv;
  const node = Bun.which("node")!;
  expect(() => assertProviderAnswers(node, cli, env)).not.toThrow();
  writeFileSync(join(dir, "provider.js"), "export {");
  expect(() => assertProviderAnswers(node, cli, env)).toThrow(/provider\.js did not load/);
}, 60_000);

test("the packed package installs into a temporary prefix and answers --version, render, hook, upgrade and provider", () => {
  bundle();
  // A Codex home with a leftover of the patched build, which the packed `hook` must not get to see.
  const home = mkdtempSync(join(tmpdir(), "cxstatusline-codex-home-"));
  writeFileSync(join(home, "hooks.json"), JSON.stringify({ hooks: { SessionStart: [hookEntry("/abs/cxstatusline")] } }));
  const r = spawnSync("bun", ["run", "check:package"], { encoding: "utf8", env: { ...process.env, CODEX_HOME: home } });
  expect(r.stderr).not.toContain("error:");
  expect(r.status).toBe(0);
  expect(r.stdout).toContain("version, renderer, hook, upgrade, provider");
}, 180_000);

describe("build-time source provenance", () => {
  const clean = (args: readonly string[]) =>
    args[0] === "rev-parse" ? { status: 0, stdout: `${"a".repeat(40)}\n` } : { status: 0, stdout: "" };

  test("a clean checkout records its exact commit", () => {
    expect(sourceProvenance(clean)).toEqual({ commit: "a".repeat(40), dirty: false });
  });
  test("a dirty checkout records the base commit and says so", () => {
    const dirty = (args: readonly string[]) =>
      args[0] === "rev-parse" ? { status: 0, stdout: `${"a".repeat(40)}\n` } : { status: 0, stdout: " M src/main.ts\n" };
    expect(sourceProvenance(dirty)).toEqual({ commit: "a".repeat(40), dirty: true });
  });
  test("no git metadata records null, never an invented commit", () => {
    expect(sourceProvenance(() => { throw new Error("not a git repository"); })).toEqual({ commit: null, dirty: false });
    expect(sourceProvenance(() => ({ status: 128, stdout: "" }))).toEqual({ commit: null, dirty: false });
    expect(sourceProvenance((args) => (args[0] === "rev-parse" ? { status: 0, stdout: "not-a-hash\n" } : { status: 0, stdout: "" })))
      .toEqual({ commit: null, dirty: false });
  });
  test("release packaging requires a clean checkout with an exact commit", () => {
    expect(() => assertReleaseProvenance({ commit: "a".repeat(40), dirty: false })).not.toThrow();
    expect(() => assertReleaseProvenance({ commit: "a".repeat(40), dirty: true })).toThrow(/dirty/i);
    expect(() => assertReleaseProvenance({ commit: null, dirty: false })).toThrow(/commit/i);
  });
});
