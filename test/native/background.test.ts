import { describe, expect, it } from "bun:test";
import { BackgroundFacts, type FactRequest } from "../../src/native/background";

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A fact whose runs stay pending until the test finishes them. */
function controlled(overrides: Partial<FactRequest<string>> = {}) {
  const runs: { signal: AbortSignal; resolve: (value: string) => void; reject: (error: Error) => void }[] = [];
  const request: FactRequest<string> = {
    ttlMs: 5_000,
    run: (signal) => new Promise((resolve, reject) => runs.push({ signal, resolve, reject })),
    ...overrides,
  };
  return { request, runs };
}

function clock() {
  let time = 1_000_000;
  return { now: () => time, advance: (ms: number) => { time += ms; } };
}

async function get(facts: BackgroundFacts, key: string, request: FactRequest<string>) {
  const value = facts.get(key, request);
  await settle();
  return value;
}

describe("BackgroundFacts", () => {
  it("returns undefined first, then the value once the run finishes", async () => {
    const facts = new BackgroundFacts();
    const { request, runs } = controlled();
    expect(await get(facts, "k", request)).toBeUndefined();
    runs[0]!.resolve("one");
    await settle();
    expect(facts.get("k", request)).toBe("one");
  });

  it("runs one at a time per key", async () => {
    const facts = new BackgroundFacts();
    const { request, runs } = controlled();
    for (let i = 0; i < 5; i += 1) await get(facts, "k", request);
    expect(runs).toHaveLength(1);
    await get(facts, "other", request);
    expect(runs).toHaveLength(2);
  });

  it("runs again after ttlMs, and serves the old value meanwhile", async () => {
    const time = clock();
    const facts = new BackgroundFacts({ now: time.now });
    const { request, runs } = controlled();
    await get(facts, "k", request);
    time.advance(400); // the ttl counts from the finish, not the start
    runs[0]!.resolve("one");
    await settle();
    time.advance(5_000);
    expect(await get(facts, "k", request)).toBe("one");
    expect(runs).toHaveLength(1);
    time.advance(1);
    expect(await get(facts, "k", request)).toBe("one");
    expect(runs).toHaveLength(2);
    expect(await get(facts, "k", request)).toBe("one");
    runs[1]!.resolve("two");
    await settle();
    expect(facts.get("k", request)).toBe("two");
  });

  it("runs again when the revision changes, at most once per second", async () => {
    const time = clock();
    const facts = new BackgroundFacts({ now: time.now });
    const { request, runs } = controlled({ ttlMs: 60_000 });
    const at = (revision: string) => get(facts, "k", { ...request, revision });
    await at("a");
    runs[0]!.resolve("one");
    await settle();
    time.advance(999);
    await at("b");
    expect(runs).toHaveLength(1);
    time.advance(1);
    await at("a");
    expect(runs).toHaveLength(1);
    expect(await at("b")).toBe("one");
    expect(runs).toHaveLength(2);
  });

  it("aborts a run after timeoutMs and keeps the last value", async () => {
    const time = clock();
    const facts = new BackgroundFacts({ now: time.now });
    const first: FactRequest<string> = { ttlMs: 0, run: async () => "one" };
    await get(facts, "k", first);
    time.advance(1);
    const signals: AbortSignal[] = [];
    // Resolves once aborted, as a killed program does: that result must not replace the value.
    const slow: FactRequest<string> = {
      ttlMs: 0,
      timeoutMs: 10,
      run: (signal) => {
        signals.push(signal);
        return new Promise((resolve) => signal.addEventListener("abort", () => resolve("killed")));
      },
    };
    facts.get("k", slow);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(signals[0]!.aborted).toBe(true);
    expect(facts.get("k", slow)).toBe("one");
  });

  it("frees the key when a run ignores the abort", async () => {
    const time = clock();
    const facts = new BackgroundFacts({ now: time.now });
    const { request, runs } = controlled({ ttlMs: 0, timeoutMs: 10 });
    facts.get("k", request);
    await new Promise((resolve) => setTimeout(resolve, 30));
    time.advance(60_000);
    await get(facts, "k", request);
    expect(runs).toHaveLength(2);
  });

  it.each([
    { ttlMs: 0, failures: 1, wait: 2_000 },
    { ttlMs: 5_000, failures: 3, wait: 40_000 },
    { ttlMs: 5_000, failures: 6, wait: 60_000 },
  ])("waits longer after repeated failures (ttl $ttlMs, $failures in a row)", async ({ ttlMs, failures, wait }) => {
    const time = clock();
    const facts = new BackgroundFacts({ now: time.now });
    const { request, runs } = controlled({ ttlMs });
    for (let i = 0; i < failures; i += 1) {
      time.advance(60_000);
      await get(facts, "k", request);
      runs[i]!.reject(new Error("no"));
      await settle();
    }
    time.advance(wait - 1);
    await get(facts, "k", { ...request, revision: "changed" });
    expect(runs).toHaveLength(failures);
    time.advance(1);
    await get(facts, "k", { ...request, revision: "changed" });
    expect(runs).toHaveLength(failures + 1);
  });

  it("forgets failures after a success", async () => {
    const time = clock();
    const facts = new BackgroundFacts({ now: time.now });
    const { request, runs } = controlled({ ttlMs: 0 });
    await get(facts, "k", request);
    runs[0]!.reject(new Error("no"));
    await settle();
    time.advance(2_000);
    await get(facts, "k", request);
    runs[1]!.resolve("one");
    await settle();
    time.advance(1);
    await get(facts, "k", request);
    expect(runs).toHaveLength(3);
  });

  it("a run that throws synchronously or rejects never reaches the caller", async () => {
    const facts = new BackgroundFacts();
    const thrown: FactRequest<string> = { ttlMs: 0, run: () => { throw new Error("sync"); } };
    const rejected: FactRequest<string> = { ttlMs: 0, run: () => Promise.reject(new Error("async")) };
    expect(await get(facts, "a", thrown)).toBeUndefined();
    expect(await get(facts, "b", rejected)).toBeUndefined();
    expect(facts.get("a", thrown)).toBeUndefined();
    expect(facts.get("b", rejected)).toBeUndefined();
  });

  it("keeps at most maxEntries, dropping the least recently used and never one that is running", async () => {
    const facts = new BackgroundFacts({ maxEntries: 2 });
    const done: FactRequest<string> = { ttlMs: 60_000, run: async () => "v" };
    const pending = controlled();
    await get(facts, "running", pending.request);
    await get(facts, "a", done);
    await get(facts, "b", done); // drops "a": "running" is older but still at work
    expect(facts.get("b", done)).toBe("v");
    expect(await get(facts, "a", done)).toBeUndefined(); // drops "b"
    pending.runs[0]!.resolve("r");
    await settle();
    expect(facts.get("running", pending.request)).toBe("r");
    await get(facts, "c", done); // "a" is now the least recently used
    expect(facts.get("running", pending.request)).toBe("r");
    expect(await get(facts, "a", done)).toBeUndefined();
  });

  it("starts nothing new while every entry is running", async () => {
    const facts = new BackgroundFacts({ maxEntries: 1 });
    const { request, runs } = controlled();
    await get(facts, "a", request);
    expect(await get(facts, "b", request)).toBeUndefined();
    expect(runs).toHaveLength(1);
  });
});
