import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolvePaths } from "../src/paths";

describe("resolvePaths", () => {
  test("uses XDG dirs and CODEX_HOME when set", () => {
    const p = resolvePaths({
      HOME: "/h",
      XDG_CONFIG_HOME: "/x/cfg",
      XDG_STATE_HOME: "/x/state",
      CODEX_HOME: "/x/codex",
    });
    expect(p.settingsFile).toBe("/x/cfg/cxstatusline/settings.json");
    expect(p.hooksFile).toBe("/x/codex/hooks.json");
  });

  test("falls back to ~/.config, ~/.local and ~/.codex", () => {
    const p = resolvePaths({ HOME: "/h" });
    expect(p.settingsFile).toBe("/h/.config/cxstatusline/settings.json");
    expect(p.stateDir).toBe("/h/.local/state/cxstatusline");
    expect(p.libexecDir).toBe("/h/.local/libexec/cxstatusline");
    expect(p.patchedBin).toBe("/h/.local/libexec/cxstatusline/codex");
    expect(p.binDir).toBe("/h/.local/bin");
    expect(p.wrapperPath).toBe("/h/.local/bin/codex");
    expect(p.codexHome).toBe("/h/.codex");
  });

  test("generations live under libexec and `current` is their sibling pointer", () => {
    const p = resolvePaths({ HOME: "/h" });
    expect(p.generationsDir).toBe("/h/.local/libexec/cxstatusline/generations");
    expect(p.currentGeneration).toBe("/h/.local/libexec/cxstatusline/current");
    // Same filesystem as `current` is what makes the pointer rename atomic.
    expect(p.generationsDir.startsWith(`${p.libexecDir}/`)).toBe(true);
    expect(p.currentGeneration.startsWith(`${p.libexecDir}/`)).toBe(true);
  });

  test("commandCacheDir follows XDG_CACHE_HOME, else ~/.cache", () => {
    expect(resolvePaths({ HOME: "/h", XDG_CACHE_HOME: "/xc" }).commandCacheDir)
      .toBe("/xc/cxstatusline/commands");
    expect(resolvePaths({ HOME: "/h" }).commandCacheDir)
      .toBe("/h/.cache/cxstatusline/commands");
  });


  test("throws without HOME", () => {
    expect(() => resolvePaths({})).toThrow(/HOME/);
  });

});
