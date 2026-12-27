import { describe, expect, it } from "bun:test";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { type ProgramRequest, runProgram } from "../../src/native/run-program";
import { findTerminals, readColumns } from "../../src/native/width";
import type { CommandResult } from "../../src/widgets/shared/command-runner";
import {
  exit, KILLED, NOTHING, ok, reader, sandbox, settle, thread, useSandbox,
} from "./facts-helpers";

useSandbox();

const WIDTH = { ...NOTHING, width: true };
const signal = new AbortController().signal;

/** `ps -o pid=,tty=,comm=` as macOS prints it, where the name is a path that may hold spaces. */
const PS = `  101 ttys001  /Applications/My Tools/bin/codex
  102 ttys002  codex
  103 ??       codex
  104 ?        codex
  105 ttys005  /usr/local/bin/codex-code-mode-host
  106 ttys006  /Users/me/codex/bin/node
`;

const lsof = (folders: Readonly<Record<number, string>>): string =>
  Object.entries(folders)
    .map(([pid, folder]) => `p${pid}\nfcwd\nn${folder}\n`)
    .join("");

interface Machine {
  readonly ps?: CommandResult;
  readonly lsof?: CommandResult;
  readonly stty?: (terminal: string) => CommandResult;
}

const machine = ({ ps, lsof: folders, stty }: Machine = {}) => (request: ProgramRequest): CommandResult => {
  if (request.file === "ps") return ps ?? ok(PS);
  if (request.file === "lsof") {
    return folders ?? ok(lsof({ 101: sandbox.repo, 102: sandbox.root }));
  }
  if (request.file === "stty") return stty?.(request.args[1]!) ?? ok("30 100\n");
  return exit(1);
};

function fake(script: (request: ProgramRequest) => CommandResult) {
  const calls: ProgramRequest[] = [];
  const run = async (request: ProgramRequest) => {
    calls.push(request);
    return script(request);
  };
  return { calls, run };
}

describe("findTerminals", () => {
  it("finds the codex process whose folder matches, asking lsof once for all of them", async () => {
    const { calls, run } = fake(machine());
    expect(await findTerminals(sandbox.repo, run, "darwin", signal)).toEqual(["/dev/ttys001"]);
    expect(calls).toMatchObject([
      { file: "ps", args: ["-u", String(process.getuid!()), "-o", "pid=,tty=,comm="] },
      { file: "lsof", args: ["-a", "-d", "cwd", "-Fpn", "-p", "101,102"] },
    ]);
  });

  it("finds a terminal at the end of a very long process list", async () => {
    // macOS lists the processes that have a terminal last, each with its program's whole path.
    const long = `console.log("1 ?? /Applications/a/long/path/to/a/helper\\n".repeat(5000) + "101 ttys001 codex")`;
    const { run } = fake(machine());
    const real = (request: ProgramRequest) =>
      request.file === "ps" ? runProgram({ ...request, file: process.execPath, args: ["-e", long] }) : run(request);
    expect(await findTerminals(sandbox.repo, real, "darwin", signal)).toEqual(["/dev/ttys001"]);
  });

  it("has lsof print folder names as they are", async () => {
    const { calls, run } = fake(machine());
    await findTerminals(sandbox.repo, run, "darwin", signal);
    // Without a UTF-8 locale lsof writes other letters as \xNN.
    expect(calls[1]!.env?.LC_ALL).toBe("en_US.UTF-8");
  });

  it("compares folders after resolving symlinks", async () => {
    const link = join(sandbox.root, "link");
    symlinkSync(sandbox.repo, link);
    for (const [asked, reported] of [[link, sandbox.repo], [sandbox.repo, link]] as const) {
      const { run } = fake(machine({ lsof: ok(lsof({ 101: reported, 102: sandbox.root })) }));
      expect(await findTerminals(asked, run, "darwin", signal)).toEqual(["/dev/ttys001"]);
    }
  });

  it("uses what lsof printed when some processes have gone", async () => {
    const { run } = fake(machine({ lsof: { ...exit(1), stdout: lsof({ 102: sandbox.repo }) } }));
    expect(await findTerminals(sandbox.repo, run, "darwin", signal)).toEqual(["/dev/ttys002"]);
  });

  it("names a terminal once however many processes use it", async () => {
    const { run } = fake(machine({
      ps: ok("1 ttys001 codex\n2 ttys001 codex\n3 ttys002 codex\n"),
      lsof: ok(lsof({ 1: sandbox.repo, 2: sandbox.repo, 3: sandbox.repo })),
    }));
    expect(await findTerminals(sandbox.repo, run, "darwin", signal)).toEqual(["/dev/ttys001", "/dev/ttys002"]);
  });

  it("ignores a terminal name with other characters", async () => {
    const { calls, run } = fake(machine({ ps: ok("1 tty;rm codex\n2 ../x codex\n3 -F codex\n") }));
    expect(await findTerminals(sandbox.repo, run, "darwin", signal)).toEqual([]);
    expect(calls.map((call) => call.file)).toEqual(["ps"]);
  });

  it("reads each process's folder from /proc on Linux", async () => {
    const asked: string[] = [];
    const readLink = async (path: string) => {
      asked.push(path);
      if (path === "/proc/1/cwd") throw new Error("gone");
      return path === "/proc/2/cwd" ? sandbox.repo : sandbox.root;
    };
    const { calls, run } = fake(machine({ ps: ok("1 pts/0 codex\n2 pts/3 codex\n3 pts/4 codex\n") }));
    expect(await findTerminals(sandbox.repo, run, "linux", signal, readLink)).toEqual(["/dev/pts/3"]);
    expect(asked).toEqual(["/proc/1/cwd", "/proc/2/cwd", "/proc/3/cwd"]);
    expect(calls.map((call) => call.file)).toEqual(["ps"]);
  });

  it("fails, rather than finding nothing, when a program gives no answer", async () => {
    for (const broken of [{ ps: exit(1) }, { ps: KILLED }, { ps: { ...ok(PS), errorCode: "ENOBUFS" } }, { lsof: KILLED }, { lsof: exit(2) }, { lsof: exit(1) }]) {
      const { run } = fake(machine(broken));
      await expect(findTerminals(sandbox.repo, run, "darwin", signal)).rejects.toThrow();
    }
  });
});

describe("readColumns", () => {
  it("asks stty for the size of that terminal", async () => {
    for (const [platform, flag] of [["darwin", "-f"], ["linux", "-F"]] as const) {
      const { calls, run } = fake(() => ok("30 100\n"));
      expect(await readColumns("/dev/ttys012", run, platform, signal)).toBe(100);
      expect(calls).toMatchObject([{ file: "stty", args: [flag, "/dev/ttys012", "size"] }]);
    }
  });

  it("is null without a usable size", async () => {
    for (const answer of [ok(""), ok("0 0\n"), ok("speed 9600 baud\n"), exit(1), KILLED]) {
      const { run } = fake(() => answer);
      expect(await readColumns("/dev/ttys012", run, "darwin", signal)).toBeNull();
    }
  });
});

describe("the width of a read", () => {
  /** Enough reads for the terminals to be found and then measured. */
  async function measured(read: ReturnType<typeof reader>["read"]) {
    for (let i = 0; i < 2; i += 1) {
      read(WIDTH);
      await settle();
    }
    return read(WIDTH).width;
  }

  it("is null and starts nothing when not needed", async () => {
    const { calls, read } = reader(machine());
    expect(read(NOTHING).width).toBeNull();
    await settle();
    expect(calls).toEqual([]);
  });

  it("is known after the terminal has been found and measured", async () => {
    const { read } = reader(machine());
    expect(read(WIDTH).width).toBeNull();
    await settle();
    expect(read(WIDTH).width).toBeNull();
    await settle();
    expect(read(WIDTH).width).toBe(100);
  });

  it("starts nothing without a folder", async () => {
    const { calls, read } = reader(machine());
    for (const cwd of [undefined, "relative/folder"]) {
      expect(read(WIDTH, { thread: { id: "t", cwd } }).width).toBeNull();
    }
    await settle();
    expect(calls).toEqual([]);
  });

  it("uses the narrowest of several terminals", async () => {
    const columns: Record<string, CommandResult> = {
      "/dev/ttys001": ok("30 120\n"),
      "/dev/ttys002": ok("30 80\n"),
      "/dev/ttys007": exit(1),
    };
    const { read } = reader(machine({
      ps: ok("1 ttys001 codex\n2 ttys002 codex\n3 ttys007 codex\n"),
      lsof: ok(lsof({ 1: sandbox.repo, 2: sandbox.repo, 3: sandbox.repo })),
      stty: (terminal) => columns[terminal]!,
    }));
    expect(await measured(read)).toBe(80);
  });

  it("looks for processes at most every 10 s and reads the size at most every 2 s", async () => {
    const { ran, read } = reader(machine());
    await measured(read);
    const counts = async (elapsed: number) => {
      sandbox.time += elapsed;
      read(WIDTH);
      await settle();
      return [ran("ps").length, ran("stty").length];
    };
    expect(await counts(2_000)).toEqual([1, 1]);
    expect(await counts(1)).toEqual([1, 2]);
    expect(await counts(7_999)).toEqual([1, 3]);
    expect(await counts(1)).toEqual([2, 3]);
  });

  it("forgets the width of a terminal that has gone", async () => {
    let gone = false;
    const { read } = reader((request) => machine(gone ? { ps: ok("") } : {})(request));
    expect(await measured(read)).toBe(100);
    gone = true;
    sandbox.time += 10_001;
    read(WIDTH);
    await settle();
    expect(read(WIDTH).width).toBeNull();
  });

  it("keeps separate terminals for separate folders", async () => {
    const other = join(sandbox.root, "other");
    mkdirSync(other);
    const { read } = reader(machine());
    expect(await measured(read)).toBe(100);
    expect(read(WIDTH, { thread: thread(other) }).width).toBeNull();
  });
});
