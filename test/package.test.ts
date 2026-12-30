import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { assertPackageFiles } from "../scripts/check-package";
import { assertExecutable, digest, host, relative, verify } from "../scripts/native-package";
import { assertReleaseProvenance, sourceProvenance } from "../scripts/provenance";
import { SOURCE_COMMIT, VERSION } from "../src/version-info";
import pkg from "../package.json";

test("native tarball requires exactly the supported executables and launcher", () => {
  expect(pkg.bin.cxstatusline).toBe("dist/cxstatusline.cmd");
  expect(pkg.files).toEqual(["dist/", "scripts/preinstall.cjs", "NOTICE", "THIRD_PARTY_NOTICES.md"]);
  const files = ["package.json", "README.md", "LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.md",
    "dist/cxstatusline.cmd", "dist/cxstatusline.js", "scripts/preinstall.cjs", "dist/manifest.json", "dist/THIRD_PARTY_LICENSES.txt",
    ...["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64", "win32-x64"].map(p => "dist/" + relative(p))];
  expect(() => assertPackageFiles(files)).not.toThrow();
  for (const required of files) expect(() => assertPackageFiles(files.filter(f => f !== required))).toThrow();
  for (const extra of [".env", "patches/manifest.json", "dist/provider.js", "dist/main.js", "dist/manifest.json"]) {
    expect(() => assertPackageFiles([...files, extra])).toThrow();
  }
});

test("native artifacts must match version, commit, platform and checksum", () => {
  const dir = mkdtempSync(join(tmpdir(), "cx-record-"));
  try {
    const file = join(dir, "artifact");
    writeFileSync(file, "example");
    const commit = "f".repeat(40);
    const record = { commit, version: pkg.version, platform: host, sha256: digest(file) };
    verify(record, host, commit, file);
    for (const key of Object.keys(record)) expect(() => verify({ ...record, [key]: "bad" }, host, commit, file)).toThrow();
    writeFileSync(file, "changed");
    expect(() => verify(record, host, commit, file)).toThrow();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a source run invents no provenance", () => {
  // Nothing is defined when the TypeScript runs straight from src/, so the constants must fall
  // back to "unknown", never to whatever git happens to say at runtime.
  expect(SOURCE_COMMIT).toBeNull();
  expect(VERSION).toMatch(/^\d+\.\d+\.\d+$/);
});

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

test("Linux artifacts must be static executables of the required architecture", () => {
  const bytes = Buffer.alloc(128);
  bytes.writeUInt32BE(0x7f454c46);
  bytes[4] = 2;
  bytes[5] = 1;
  bytes.writeUInt16LE(3, 16);
  bytes.writeUInt16LE(62, 18);
  bytes.writeBigUInt64LE(64n, 32);
  bytes.writeUInt16LE(56, 54);
  bytes.writeUInt16LE(1, 56);
  bytes.writeUInt32LE(1, 64);
  assertExecutable("linux-x64", bytes);
  for (const name of ["linux-arm64", "darwin-x64", "win32-x64"]) expect(() => assertExecutable(name, bytes)).toThrow();
  bytes.writeUInt32LE(3, 64);
  expect(() => assertExecutable("linux-x64", bytes)).toThrow();
});
