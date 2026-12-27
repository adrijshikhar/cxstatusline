import { describe, expect, it } from "bun:test";
import { mkdirSync } from "node:fs";
import { freemem, totalmem } from "node:os";
import { join } from "node:path";
import { needsOf } from "../../src/native/facts";
import { DEFAULT_SETTINGS, type Settings } from "../../src/types/Settings";
import type { WidgetType } from "../../src/types/Widget";
import { parseVmStat } from "../../src/utils/memory";
import {
  answers, JSON_NEEDS, NOTHING, PR_NEEDS, reader, sandbox, settle, SYMBOLIC_REF,
  thread, useSandbox, VM_STAT, VM_USED,
} from "./facts-helpers";

useSandbox();

describe("needsOf", () => {
  const withWidget = (type: WidgetType): Settings => ({ ...DEFAULT_SETTINGS, lines: [[], [{ id: "x", type }]] });

  it("is only the memory for the default settings", () => {
    expect(needsOf(DEFAULT_SETTINGS)).toEqual({ ...NOTHING, memory: true });
  });

  it("follows the widgets on any line", () => {
    expect(needsOf(withWidget("git-review"))).toEqual(PR_NEEDS);
    expect(needsOf(withWidget("custom-command"))).toEqual(JSON_NEEDS);
    expect(needsOf(withWidget("free-memory"))).toEqual({ ...NOTHING, memory: true });
    expect(needsOf(withWidget("terminal-width"))).toEqual({ ...NOTHING, width: true });
  });

  it("needs the width for the flex modes that subtract from it", () => {
    for (const flexMode of ["full-until-compact", "full-minus-40"] as const) {
      expect(needsOf({ ...withWidget("model"), flexMode })).toEqual({ ...NOTHING, width: true });
    }
  });
});

describe("a read", () => {
  it("asks for nothing the layout does not use", async () => {
    const { calls, read } = reader();
    const needs = needsOf({ ...DEFAULT_SETTINGS, lines: [[{ id: "x", type: "model" }]] });
    read(needs);
    await settle();
    read(needs);
    expect(calls).toEqual([]);
  });

  it("finds the project root without starting a program", () => {
    const nested = join(sandbox.repo, "src", "deep");
    mkdirSync(nested, { recursive: true });
    const { calls, read } = reader();
    expect(read(NOTHING, { thread: thread(nested) }).local).toEqual({
      hostname: "box",
      projectRoot: sandbox.repo,
      startedAt: new Date(1_000_000).toISOString(),
    });
    expect(calls).toEqual([]);
  });

  it("keeps startedAt as the first time a thread was seen, for at most 200 threads", () => {
    const { read } = reader();
    const startedAt = (id: string) => read(NOTHING, { thread: thread(sandbox.repo, id) }).local.startedAt;
    const first = startedAt("kept");
    const dropped = startedAt("dropped");
    for (let i = 0; i < 199; i += 1) {
      sandbox.time += 1;
      startedAt(`other-${i}`);
      expect(startedAt("kept")).toBe(first);
    }
    expect(startedAt("dropped")).not.toBe(dropped);
  });

  it("outside a repository no Git program is started", async () => {
    const outside = join(sandbox.root, "plain");
    mkdirSync(outside);
    const { calls, read } = reader();
    const { source, local } = read({ ...PR_NEEDS, json: true }, { thread: thread(outside) });
    expect(source.git(SYMBOLIC_REF, outside, "utf8")).toBeNull();
    expect(source.changes(outside)).toBeNull();
    await settle();
    expect(local.projectRoot).toBeUndefined();
    expect(calls).toEqual([]);
  });

  it("runs no Git without a folder", async () => {
    const { calls, read } = reader();
    for (const cwd of [undefined, "relative/folder"]) {
      const { source, local } = read({ ...PR_NEEDS, json: true }, { thread: { id: "t", cwd } });
      expect(source.git(SYMBOLIC_REF, cwd, "utf8")).toBeNull();
      expect(source.changes(cwd)).toBeNull();
      expect(local.projectRoot).toBeUndefined();
    }
    await settle();
    expect(calls).toEqual([]);
  });

  it("gives the branch to custom commands only", async () => {
    for (const [needs, branch] of [[JSON_NEEDS, "main"], [PR_NEEDS, undefined]] as const) {
      const { read } = reader(answers);
      read(needs);
      await settle();
      expect(read(needs).local.branch).toBe(branch);
    }
  });
});

describe("memory", () => {
  const fromOs = () => ({ total: totalmem(), used: expect.any(Number) });

  it("reads vm_stat in the background on macOS, at most once per 10 s", async () => {
    const { calls, read } = reader();
    const needs = { ...NOTHING, memory: true };
    expect(read(needs).memory).toEqual(fromOs());
    await settle();
    expect(read(needs).memory).toEqual({ total: totalmem(), used: Math.min(totalmem(), VM_USED) });
    sandbox.time += 10_000;
    read(needs).memory;
    await settle();
    expect(calls).toHaveLength(1);
    sandbox.time += 1;
    read(needs).memory;
    await settle();
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ file: "vm_stat", args: [] });
  });

  it("asks the operating system elsewhere", async () => {
    const { calls, read } = reader(answers, "linux");
    const before = freemem();
    const usage = read({ ...NOTHING, memory: true }).memory;
    await settle();
    expect(usage.total).toBe(totalmem());
    // Free memory moves between the two samples.
    expect(Math.abs(usage.used - (totalmem() - before))).toBeLessThan(totalmem() / 4);
    expect(calls).toEqual([]);
  });

  it("parses real vm_stat output", () => {
    expect(parseVmStat(VM_STAT)).toBe(VM_USED);
    expect(parseVmStat("Pages active: 1.")).toBeNull();
  });
});
