import { spawnSync } from "node:child_process";
import { describe, expect, test } from "bun:test";
import { runUpdateTool, type UpdateToolDeps } from "../src/commands/update-tool";

function mockIo() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    io: {
      env: {},
      stdin: () => "",
      stdout: (s: string) => out.push(s),
      stderr: (s: string) => err.push(s),
      now: () => new Date(),
    },
    out,
    err,
  };
}

describe("update-tool", () => {
  test.each(["0.9.1", "0.9.0"])("0.9.1 is up to date when the latest is %s", async (latest) => {
    const { io, out } = mockIo();
    expect(await runUpdateTool([], io, { fetchLatestVersion: async () => latest, currentVersion: "0.9.1" })).toBe(0);
    expect(out.join("")).toContain("cxstatusline is already up to date (0.9.1)");
  });

  test("--check flag reports update available without executing installation", async () => {
    const { io, out } = mockIo();
    let executed = false;
    const deps: UpdateToolDeps = {
      fetchLatestVersion: async () => "0.9.2",
      currentVersion: "0.9.1",
      execCommand: () => {
        executed = true;
        return { status: 0, stdout: "", stderr: "" };
      },
    };
    const code = await runUpdateTool(["--check"], io, deps);
    expect(code).toBe(0);
    expect(out.join("")).toContain("Update available: 0.9.1 -> 0.9.2");
    expect(executed).toBe(false);
  });

  // Bun takes --cwd only after the subcommand
  test.each([
    [{ type: "npm" }, ["npm install -g cxstatusline@latest"], "Successfully updated cxstatusline to 0.9.2"],
    [{ type: "bun" }, ["bun add -g cxstatusline@latest"], "Successfully updated cxstatusline to 0.9.2"],
    [{ type: "git", repoDir: "/path/to/repo" }, [
      "git -C /path/to/repo pull origin main",
      "bun install --cwd /path/to/repo --frozen-lockfile",
      "bun run --cwd /path/to/repo build",
    ], "Successfully updated cxstatusline from git checkout"],
  ] as const)("updates %j the way it was installed", async (install, commands, said) => {
    const { io, out } = mockIo();
    const ran: string[] = [];
    const code = await runUpdateTool([], io, {
      fetchLatestVersion: async () => "0.9.2",
      currentVersion: "0.9.1",
      detectInstallType: () => install,
      execCommand: (cmd, args) => {
        ran.push(`${cmd} ${args.join(" ")}`);
        return { status: 0, stdout: "", stderr: "" };
      },
    });
    expect(code).toBe(0);
    expect(ran).toEqual([...commands]);
    expect(out.join("")).toContain(said);
  });

  test("handles registry lookup failure gracefully", async () => {
    const { io, err } = mockIo();
    const deps: UpdateToolDeps = {
      fetchLatestVersion: async () => null,
      currentVersion: "0.9.1",
    };
    const code = await runUpdateTool([], io, deps);
    expect(code).toBe(1);
    expect(err.join("")).toContain("Failed to check for updates");
  });

  test("handles failed update command", async () => {
    const { io, err } = mockIo();
    const deps: UpdateToolDeps = {
      fetchLatestVersion: async () => "0.9.2",
      currentVersion: "0.9.1",
      detectInstallType: () => ({ type: "npm" }),
      execCommand: () => ({ status: 1, stdout: "", stderr: "EACCES permission denied" }),
    };
    const code = await runUpdateTool([], io, deps);
    expect(code).toBe(1);
    expect(err.join("")).toContain("Failed to update cxstatusline");
    expect(err.join("")).toContain("EACCES permission denied");
  });

  test("bun install and run args are accepted by real bun cli without script-not-found error", () => {
    // Proves that 'bun install --cwd <dir>' and 'bun run --cwd <dir>' are valid syntax for the real Bun runtime
    const installCheck = spawnSync("bun", ["install", "--cwd", process.cwd(), "--help"], { encoding: "utf8" });
    expect(installCheck.status).toBe(0);
    expect(installCheck.stdout).toContain("--cwd");

    const runCheck = spawnSync("bun", ["run", "--cwd", process.cwd(), "--help"], { encoding: "utf8" });
    expect(runCheck.status).toBe(0);
    expect(runCheck.stdout).toContain("--cwd");

    // Conversely, proves that the previous buggy order fails in the real Bun runtime
    const buggyCheck = spawnSync("bun", ["--cwd", process.cwd(), "install", "--help"], { encoding: "utf8" });
    expect(buggyCheck.status).not.toBe(0);
    expect(buggyCheck.stderr).toContain('Script not found "install"');
  });
});
