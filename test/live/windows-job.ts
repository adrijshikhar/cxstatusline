/**
 * Give each ConPTY session its own Windows job. The launcher joins before it starts
 * Codex so that even its earliest children belong to this run. The test runner
 * holds the only lasting handle; if it crashes Windows also stops the descendants.
 */
import { dlopen } from "bun:ffi";
import { execFileSync } from "node:child_process";

function kernel() {
  return dlopen("kernel32.dll", {
    CreateJobObjectW: { args: ["ptr", "ptr"], returns: "ptr" },
    OpenJobObjectW: { args: ["u32", "i32", "ptr"], returns: "ptr" },
    SetInformationJobObject: { args: ["ptr", "u32", "ptr", "u32"], returns: "i32" },
    AssignProcessToJobObject: { args: ["ptr", "ptr"], returns: "i32" },
    QueryInformationJobObject: { args: ["ptr", "u32", "ptr", "u32", "ptr"], returns: "i32" },
    TerminateJobObject: { args: ["ptr", "u32"], returns: "i32" },
    OpenProcess: { args: ["u32", "i32", "u32"], returns: "ptr" },
    CloseHandle: { args: ["ptr"], returns: "i32" },
  });
}

const wide = (value: string) => Buffer.from(value + "\0", "utf16le");

if (import.meta.main) {
  const lib = kernel();
  const win = lib.symbols;
  const [, , name, ...command] = process.argv;
  const job = win.OpenJobObjectW(1 /* ASSIGN_PROCESS */, 0, wide(name!));
  const self = win.OpenProcess(0x101 /* SET_QUOTA | TERMINATE */, 0, process.pid);
  if (!job || !self || !win.AssignProcessToJobObject(job, self)) throw new Error("cannot join test job");
  win.CloseHandle(self);
  win.CloseHandle(job);
  lib.close();
  process.exitCode = await Bun.spawn(command, { stdio: ["inherit", "inherit", "inherit"] }).exited;
}

export function windowsJob() {
  const name = `cxstatusline-${crypto.randomUUID()}`;
  const lib = kernel();
  const win = lib.symbols;
  const handle = win.CreateJobObjectW(null, wide(name));
  if (!handle) throw new Error("cannot create test job");
  function close() {
    win.CloseHandle(handle);
    lib.close();
  }
  // JOBOBJECT_EXTENDED_LIMIT_INFORMATION (64-bit ABI), BasicLimitInformation.LimitFlags.
  const limits = Buffer.alloc(144);
  limits.writeUInt32LE(0x2000 /* KILL_ON_JOB_CLOSE */, 16);
  if (!win.SetInformationJobObject(handle, 9, limits, limits.length)) {
    close();
    throw new Error("cannot set test job cleanup");
  }

  function pids(): number[] {
    // JOBOBJECT_BASIC_PROCESS_ID_LIST: assigned count, returned count, then ULONG_PTRs.
    const list = Buffer.alloc(8 + 8 * 512);
    if (!win.QueryInformationJobObject(handle, 3, list, list.length, null)) throw new Error("cannot query test job");
    const count = list.readUInt32LE(4);
    if (count !== list.readUInt32LE(0)) throw new Error("incomplete test job process list");
    return Array.from({ length: count }, (_, i) => Number(list.readBigUInt64LE(8 + i * 8)));
  }

  function commands(): string[] {
    const ids = pids();
    if (!ids.length) throw new Error("no processes in test job");
    const filter = ids.map(id => `ProcessId=${id}`).join(" OR ");
    const query = `$ErrorActionPreference='Stop'; Get-CimInstance Win32_Process -Filter '${filter}' | ForEach-Object { $_.CommandLine }`;
    const lines = execFileSync("powershell.exe", ["-NoProfile", "-Command", query], { encoding: "utf8", timeout: 10_000 });
    if (!lines.trim()) throw new Error("cannot read test job command lines");
    return lines.trim().split(/\r?\n/);
  }

  async function terminate() {
    if (!win.TerminateJobObject(handle, 1)) throw new Error("cannot stop test job");
    const end = Date.now() + 3_000;
    while (pids().length && Date.now() < end) await Bun.sleep(25);
    return pids().map(String);
  }

  return { launcher: [process.execPath, import.meta.path, name], pids, commands, terminate, close };
}
