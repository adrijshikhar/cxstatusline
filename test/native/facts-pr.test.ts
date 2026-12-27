import { describe, expect, it, jest } from "bun:test";
import type { CommandResult } from "../../src/widgets/shared/command-runner";
import {
  answers, exit, hang, JSON_NEEDS, KILLED, ok, PR_NEEDS, reader, sandbox, settle, useSandbox,
} from "./facts-helpers";

useSandbox();

const NONE = 'no pull requests found for branch "main"\n';
const OPEN = ok('{"number":7,"state":"OPEN"}');

/** The number after `gh` has had time to answer. */
function watch(script: () => CommandResult | Promise<CommandResult>) {
  const { read, calls, ran } = reader((request) => (request.file === "gh" ? script() : answers(request)));
  const look = async () => {
    read(PR_NEEDS);
    await settle();
    read(PR_NEEDS);
    await settle();
    return read(PR_NEEDS).local.pr;
  };
  return { look, calls, ran };
}

describe("the pull request", () => {
  it("is asked for when the layout has the PR widget or a custom command", async () => {
    for (const needs of [PR_NEEDS, JSON_NEEDS]) {
      const { ran, read } = reader();
      read(needs);
      await settle();
      read(needs);
      await settle();
      expect(read(needs).local.pr).toBe(7);
      expect(ran("gh")).toHaveLength(1);
    }
  });

  it("runs gh pr view, hardened and without prompts", async () => {
    const { read, ran } = reader();
    read(PR_NEEDS);
    await settle();
    read(PR_NEEDS);
    await settle();
    const [call] = ran("gh");
    expect(call!.args).toEqual(["pr", "view", "--json", "number,state", "--", "main"]);
    expect(call!.cwd).toBe(sandbox.repo);
    expect(call!.stderr).toBe(true);
    expect(call!.env).toMatchObject({
      MARKER: "yes",
      GH_PROMPT_DISABLED: "1",
      GH_NO_UPDATE_NOTIFIER: "1",
      GIT_TERMINAL_PROMPT: "0",
      GIT_NO_LAZY_FETCH: "1",
      GIT_ALLOW_PROTOCOL: "",
      GIT_CONFIG_COUNT: "4",
      GIT_CONFIG_KEY_0: "core.fsmonitor",
      GIT_CONFIG_KEY_1: "safe.bareRepository",
      GIT_CONFIG_KEY_2: "core.hooksPath",
      GIT_CONFIG_KEY_3: "diff.autoRefreshIndex",
    });
  });

  it("runs gh at most once per 60 s per folder and branch", async () => {
    let branch = "main";
    const reading = reader((request) => answers(request, branch));
    const { ran } = reading;
    const read = async (revision: string) => {
      reading.read(PR_NEEDS, { revision });
      await settle();
    };
    await read("a");
    await read("a");
    sandbox.time += 60_000;
    await read("b");
    expect(ran("gh")).toHaveLength(1);
    sandbox.time += 1;
    await read("b");
    expect(ran("gh")).toHaveLength(2);
    branch = "feature";
    sandbox.time += 5_001;
    await read("b");
    await read("b");
    expect(ran("gh")).toHaveLength(3);
  });

  it("has a number only for an open pull request", async () => {
    const cases: [CommandResult, number | undefined][] = [
      [OPEN, 7],
      [ok('{"number":7,"state":"MERGED"}'), undefined],
      [ok('{"number":7,"state":"CLOSED"}'), undefined],
      [ok("not json"), undefined],
      [exit(1, NONE), undefined],
    ];
    for (const [result, pr] of cases) {
      expect(await watch(() => result).look()).toBe(pr);
    }
  });

  it("is forgotten only when gh says there is none", async () => {
    let gh = OPEN;
    const { look } = watch(() => gh);
    expect(await look()).toBe(7);
    const failures = [
      exit(1, "error connecting to api.github.com\n"),
      exit(1),
      exit(4, NONE),
      ok("not json"),
      KILLED,
      { ...KILLED, signal: null, errorCode: "ENOENT" },
    ];
    for (const failure of failures) {
      gh = failure;
      sandbox.time += 60_001;
      expect(await look()).toBe(7);
    }
    gh = exit(1, NONE);
    sandbox.time += 60_001;
    expect(await look()).toBeUndefined();
  });

  it("is kept while gh hangs", async () => {
    jest.useFakeTimers();
    let hangs = false;
    const { read, calls } = reader((request) => {
      if (request.file !== "gh") return answers(request);
      return hangs ? hang(request) : OPEN;
    });
    const look = async () => {
      const { local } = read(PR_NEEDS);
      await settle();
      return local.pr;
    };
    await look();
    await look();
    expect(await look()).toBe(7);
    hangs = true;
    sandbox.time += 60_001;
    await look();
    jest.advanceTimersByTime(10_000);
    await settle();
    expect(calls.filter((call) => call.file === "gh").at(-1)!.signal.aborted).toBe(true);
    expect(await look()).toBe(7);
  });
});
