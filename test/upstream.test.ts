import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { resolvePaths } from "../src/paths";
import { readUpstreamVersion, resolveUpstream } from "../src/codex/upstream";
import { fakeExec, tmpEnv } from "./helpers";
import { isOurWrapper } from "../src/legacy/patched-setup";
import { wrapperScript } from "./legacy/patched-build";

function exe(path: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "#!/bin/sh\necho codex-cli 0.152.1\n");
  chmodSync(path, 0o755);
}

describe("resolveUpstream", () => {
  test("PATH aliases to our binaries are never upstream", () => {
    const { env, root } = tmpEnv();
    const p = resolvePaths(env);
    mkdirSync(p.binDir, { recursive: true });
    writeFileSync(p.wrapperPath, wrapperScript(p.patchedBin, "/cx"), { mode: 0o755 });
    exe(p.patchedBin);
    const alias = join(root, "alias");
    mkdirSync(alias);
    symlinkSync(p.wrapperPath, join(alias, "codex"));
    expect(resolveUpstream(p, { ...env, PATH: alias }, isOurWrapper)).toBeNull();
    expect(resolveUpstream(p, { ...env, PATH: p.libexecDir }, isOurWrapper)).toBeNull();
    expect(resolveUpstream(p, { ...env, PATH: "" }, isOurWrapper)).toBeNull();
  });
  test("Standalone: ~/.local/bin/codex is upstream's own symlink -> its target", () => {
    const { env, root } = tmpEnv();
    const p = resolvePaths(env);
    const real = join(root, ".codex/packages/standalone/current/bin/codex");
    exe(real);
    mkdirSync(p.binDir, { recursive: true });
    symlinkSync(real, p.wrapperPath);
    expect(resolveUpstream(p, env, () => false)).toBe(real);
  });
  test("a link to nothing runnable does not hide a Codex on PATH, and is reported when there is none", () => {
    const { env, root } = tmpEnv();
    const p = resolvePaths(env);
    const gone = join(root, "gone", "codex");
    mkdirSync(p.binDir, { recursive: true });
    symlinkSync(gone, p.wrapperPath);
    expect(resolveUpstream(p, env, () => false)).toBe(gone);
    const brew = join(root, "usr-bin", "codex");
    exe(brew);
    expect(resolveUpstream(p, env, () => false)).toBe(brew);
  });
  test("our own wrapper at ~/.local/bin/codex is skipped; PATH walk finds upstream", () => {
    const { env, root } = tmpEnv();
    const p = resolvePaths(env);
    mkdirSync(p.binDir, { recursive: true });
    writeFileSync(p.wrapperPath, "#!/bin/sh\n# cxstatusline-wrapper v1\n");
    const brew = join(root, "usr-bin", "codex");
    exe(brew);
    expect(resolveUpstream(p, env, (f) => f === p.wrapperPath)).toBe(brew);
  });
  test("a real file at the launcher path that is not ours is stock Codex", () => {
    const { env } = tmpEnv();
    const p = resolvePaths(env);
    exe(p.wrapperPath); // a regular file we did not write
    expect(resolveUpstream(p, { ...env, PATH: p.binDir }, () => false)).toBe(p.wrapperPath);
  });
  test("the PATH walk never returns anything inside our own bin dir", () => {
    const { env, root } = tmpEnv();
    const p = resolvePaths(env);
    // Our wrapper occupies ~/.local/bin/codex, and ~/.local/bin is first on PATH.
    mkdirSync(p.binDir, { recursive: true });
    writeFileSync(p.wrapperPath, "#!/bin/sh\n# cxstatusline-wrapper v1\n");
    chmodSync(p.wrapperPath, 0o755);
    const elsewhere = join(root, "usr-bin", "codex");
    exe(elsewhere);
    const r = resolveUpstream(p, { ...env, PATH: `${p.binDir}:${join(root, "usr-bin")}` }, (f) => f === p.wrapperPath);
    expect(r).toBe(elsewhere);
  });
  test("nothing anywhere -> null", () => {
    const { env } = tmpEnv();
    expect(resolveUpstream(resolvePaths(env), env, () => false)).toBeNull();
  });
});

describe("readUpstreamVersion", () => {
  test("parses `--version` output", () => {
    const { run, calls } = fakeExec(() => ({ stdout: "codex-cli 0.152.1\n" }));
    expect(readUpstreamVersion("/x/codex", run)?.raw).toBe("0.152.1");
    expect(calls[0]?.cmd).toBe("/x/codex");
    expect(calls[0]?.args).toEqual(["--version"]);
  });
  test("non-zero exit or garbage -> null", () => {
    expect(readUpstreamVersion("/x/codex", fakeExec(() => ({ status: 1 })).run)).toBeNull();
    expect(readUpstreamVersion("/x/codex", fakeExec(() => ({ stdout: "nope" })).run)).toBeNull();
  });
});
