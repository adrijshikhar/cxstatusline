import { describe, expect, it, jest } from "bun:test";
import type { WidgetItem } from "../../src/types/Widget";
import { hang, ok, reader, sandbox, settle, thread, useSandbox } from "./facts-helpers";

useSandbox();

const item = (extra: Partial<WidgetItem> = {}): WidgetItem => ({
  id: "c", type: "custom-command", commandPath: "my-command", ...extra,
});

describe("custom commands", () => {
  async function ask(
    reading: ReturnType<typeof reader>,
    revision: string,
    widget = item(),
    cwd: string | undefined = sandbox.repo,
    threadId = "t1"
  ) {
    const { source } = reading.read(undefined, { revision, thread: thread(sandbox.repo, threadId) });
    const value = source.command(widget, "{}", cwd);
    await settle();
    return value;
  }

  it("runs through the shell, in the folder, with the payload on stdin", async () => {
    const reading = reader();
    const { calls } = reading;
    reading.read().source.command(item(), '{"a":1}', sandbox.repo);
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ file: "my-command", args: [], shell: true, cwd: sandbox.repo, input: '{"a":1}' });
    expect(calls[0]!.env).toMatchObject({ MARKER: "yes" });
    expect(await ask(reading, "r")).toEqual({ ...ok("out\n"), timedOut: false });
  });

  it("runs nothing without a folder", async () => {
    const reading = reader();
    expect(await ask(reading, "r", item(), "")).toBeUndefined();
    expect(reading.calls).toEqual([]);
  });

  it("shares one run between widgets with the same command and folder", async () => {
    const reading = reader();
    const { calls } = reading;
    const { source } = reading.read();
    source.command(item(), "first", sandbox.repo);
    source.command(item({ id: "d", refreshMs: 1_000 }), "second", sandbox.repo);
    await settle();
    expect(calls.map((call) => call.input)).toEqual(["first"]);
    await ask(reading, "r", item({ commandPath: "other" }));
    await ask(reading, "r", item(), sandbox.root);
    expect(calls).toHaveLength(3);
  });

  it("never shows one thread what was computed from another's data", async () => {
    let runs = 0;
    const reading = reader(() => ok(`run ${(runs += 1)}`));
    await ask(reading, "r");
    expect(await ask(reading, "r", item(), sandbox.repo, "t2")).toBeUndefined();
    expect((await ask(reading, "r"))!.stdout).toBe("run 1");
    expect((await ask(reading, "r", item(), sandbox.repo, "t2"))!.stdout).toBe("run 2");
  });

  it("without refreshMs runs again when the revision changes, and otherwise once per 60 s", async () => {
    const reading = reader();
    const { calls } = reading;
    await ask(reading, "a");
    sandbox.time += 60_000;
    await ask(reading, "a");
    expect(calls).toHaveLength(1);
    sandbox.time += 1;
    await ask(reading, "a");
    expect(calls).toHaveLength(2);
    sandbox.time += 1_000;
    await ask(reading, "b");
    expect(calls).toHaveLength(3);
  });

  it("with refreshMs uses resolveRefresh, whatever the revision", async () => {
    const reading = reader();
    const { calls } = reading;
    const widget = item({ refreshMs: 10 });
    await ask(reading, "a", widget);
    sandbox.time += 1_000;
    await ask(reading, "b", widget);
    expect(calls).toHaveLength(1);
    sandbox.time += 1;
    await ask(reading, "b", widget);
    expect(calls).toHaveLength(2);
  });

  it("shows a timeout after 10 s whatever the timeout setting says, and recovers", async () => {
    jest.useFakeTimers();
    let hangs = true;
    const reading = reader((request) => (hangs ? hang(request) : ok("back\n")));
    const { calls } = reading;
    const widget = item({ timeout: 100 });
    expect(await ask(reading, "r", widget)).toBeUndefined();
    jest.advanceTimersByTime(9_999);
    expect(calls[0]!.signal.aborted).toBe(false);
    jest.advanceTimersByTime(1);
    await settle();
    expect(await ask(reading, "r", widget)).toEqual({ status: null, signal: "SIGKILL", stdout: "", timedOut: true });

    hangs = false;
    sandbox.time += 60_001;
    await ask(reading, "r", widget);
    expect(await ask(reading, "r", widget)).toEqual({ ...ok("back\n"), timedOut: false });
  });
});
