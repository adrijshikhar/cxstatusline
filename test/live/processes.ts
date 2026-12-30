/**
 * Finds and stops the processes of one live run, and never any other: the developer's own Codex
 * and its background server run on the same machine.
 */

export interface Running {
  readonly pid: number;
  readonly ppid: number;
  readonly pgid: number;
  /** With the pid, says which process this is: a pid alone is handed out again. */
  readonly started: string;
  readonly command: string;
}

export interface Owner {
  /** The run's home. Its name is random, so only the run's processes have it in their command line. */
  readonly root: string;
  /** The test runner. */
  readonly self: number;
  /** The pid of the terminal's Codex, only while it is known to be running. */
  readonly codex?: number;
}

const PS = ["ps", "-A", "-ww", "-o", "pid=,ppid=,pgid=,lstart=,args="];
const LINE = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/;

export function parseProcesses(output: string): Running[] {
  return output.split("\n").flatMap((line) => {
    const match = LINE.exec(line);
    if (!match) return [];
    const [, pid, ppid, pgid, started, command] = match;
    return [{ pid: Number(pid), ppid: Number(ppid), pgid: Number(pgid), started: started!, command: command! }];
  });
}

/** Throws rather than return an empty table, which would read as "nothing left running". */
export function listProcesses(ps: readonly string[] = PS): Running[] {
  // Only the date format is fixed, so that `lstart` can be read; command lines keep their encoding.
  const env = { ...process.env, LC_ALL: "", LC_TIME: "C" };
  const { exitCode, stdout, stderr } = Bun.spawnSync([...ps], { env });
  if (exitCode !== 0) throw new Error(`${ps[0]} failed with ${exitCode}: ${stderr.toString().trim()}`);
  const table = parseProcesses(stdout.toString());
  if (table.length === 0) throw new Error(`${ps[0]} listed no processes`);
  return table;
}

/**
 * The run's processes: those naming its home, which the background server and its updater do, and
 * the terminal's Codex; then their descendants and the members of groups they lead. A group that one
 * of them merely belongs to is not taken, as it may be somebody's shell pipeline.
 */
export function selectRun(table: readonly Running[], owner: Owner): Running[] {
  const own = table.find((p) => p.pid === owner.self)?.pgid;
  if (own === undefined) throw new Error("the process table does not list our own process");
  const others = table.filter((p) => p.pid !== owner.self && p.pgid !== own);
  // Codex is our child: a process that got its pid after it ended is not.
  const isCodex = (p: Running): boolean => p.pid === owner.codex && p.ppid === owner.self;
  const found = new Set(others.filter((p) => isCodex(p) || p.command.includes(owner.root)));
  let size = -1;
  while (size !== found.size) {
    size = found.size;
    const pids = new Set([...found].map((p) => p.pid));
    for (const p of others) if (pids.has(p.ppid) || pids.has(p.pgid)) found.add(p);
  }
  return [...found];
}

/** Those of `known` still in `table`. A reused pid has another start time or command. */
export function stillRunning(known: readonly Running[], table: readonly Running[]): Running[] {
  return known.filter((k) => table.some((p) => p.pid === k.pid && p.started === k.started && p.command === k.command));
}

/** A process ended by a signal has no exit code, only the signal. */
export const ended = (proc: Bun.Subprocess): boolean => proc.exitCode !== null || proc.signalCode !== null;

export interface Run {
  readonly job?: ReturnType<typeof import("./windows-job").windowsJob>;
  readonly root: string;
  readonly codex: Bun.Subprocess;
  /** Asks the background server to stop, when the run has one. */
  readonly stopServer: () => Promise<void>;
}

export interface Stopped {
  readonly processes: string[];
  readonly leftovers: string[];
}

const mine = (run: Run): Running[] =>
  selectRun(listProcesses(), { root: run.root, self: process.pid, codex: ended(run.codex) ? undefined : run.codex.pid });

function kill(processes: readonly Running[]): void {
  for (const p of processes) {
    try {
      process.kill(p.pid, "SIGKILL");
    } catch {
      // It exited between the listing and the signal.
    }
  }
}

/** `daemon stop` leaves the updater running, so whatever it does not stop is killed. */
async function stopListed(run: Run): Promise<Stopped> {
  const before = mine(run);
  await run.stopServer();
  run.codex.kill("SIGTERM");
  await Promise.race([run.codex.exited, Bun.sleep(2000)]);
  // Listed again, as stopping can start processes that were not there before.
  const now = mine(run);
  const rest = [...stillRunning(before, listProcesses()), ...now];
  kill(rest);
  const survivors = (): Running[] => [...stillRunning(rest, listProcesses()), ...mine(run)];
  const until = Date.now() + 3000;
  while (survivors().length > 0 && Date.now() < until) await Bun.sleep(50);
  return { processes: before.map((p) => p.command), leftovers: [...new Set(survivors().map((p) => p.command))] };
}

export async function stopRun(run: Run): Promise<Stopped> {
  if (run.job) {
    try {
      const processes = run.job.commands();
      await run.stopServer();
      const leftovers = await run.job.terminate();
      await run.codex.exited;
      return { processes, leftovers };
    } finally {
      run.job.close();
    }
  }
  try {
    return await stopListed(run);
  } catch (error) {
    // Without a process table, only what we hold a handle to can be stopped.
    await run.stopServer();
    run.codex.kill("SIGKILL");
    throw error;
  }
}
