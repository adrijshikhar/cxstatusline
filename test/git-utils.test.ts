import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import * as childProcess from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { GIT_EXEC_TIMEOUT, defaultGitRunner, isDefinitelyOutsideGitRepository, runGit, clearGitCache } from "../src/utils/git";
import { GIT_HARDENING_ARGS } from "../src/utils/git-hardening";
import type { RenderContext } from "../src/types/RenderContext";

describe("git runner timeout", () => {
  it("passes timeout: GIT_EXEC_TIMEOUT in spawnSync options", () => {
    const spy = spyOn(childProcess, "spawnSync").mockReturnValue({
      stdout: "clean\n",
      status: 0,
      error: undefined,
    } as any);
    const lookup = spyOn(childProcess, "execFileSync").mockReturnValue("");

    try {
      const output = defaultGitRunner(["status", "--porcelain"], "/mock/repo");
      expect(output).toBe("clean\n");
      expect(spy).toHaveBeenCalledTimes(1);
      const call = spy.mock.calls[0];
      expect(call).toBeDefined();
      expect(call?.[0]).toBe("git");
      expect(call?.[1]).toEqual([...GIT_HARDENING_ARGS, "status", "--porcelain"]);
      expect(call?.[2]).toMatchObject({
        cwd: "/mock/repo",
        timeout: GIT_EXEC_TIMEOUT,
      });
    } finally {
      spy.mockRestore();
      lookup.mockRestore();
    }
  });

  it("returns true for a temp directory without git markers", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cxstatusline-no-git-"));
    try {
      expect(isDefinitelyOutsideGitRepository(tmp)).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  describe("git command cache TTL timestamping", () => {
    let tempDir: string;

    beforeEach(() => {
      clearGitCache();
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cxstatusline-git-cache-test-"));
      fs.mkdirSync(path.join(tempDir, ".git"));
      fs.writeFileSync(path.join(tempDir, ".git", "HEAD"), "ref: refs/heads/main\n");
    });

    afterEach(() => {
      clearGitCache();
      fs.rmSync(tempDir, { recursive: true, force: true });
    });

    // The command took 6s, longer than the 5s TTL
    it.each([
      ["command", (): string => " M src/app.ts\0", " M src/app.ts\0"],
      ["failure", (): string => { throw new Error("spawnSync git ETIMEDOUT"); }, null],
    ] as const)("gives a slow %s a full TTL measured from when git ended", (_, answer, expected) => {
      let currentTime = 1000;
      let runs = 0;
      const nowSpy = spyOn(Date, "now").mockImplementation(() => currentTime);
      const execSpy = spyOn(childProcess, "execFileSync").mockImplementation(((_file: string, args: string[]): string => {
        if (args.includes("config")) return ""; // the filter lookup before the command
        runs += 1;
        currentTime = 7000;
        return answer();
      }) as never);
      const context: RenderContext = {
        data: { payload_version: 1, session: { cwd: tempDir } },
        gitCacheTtlSeconds: 5, now: new Date(), terminalWidth: 80, isPreview: false,
      };
      const ask = (): [string | null, number] => [runGit("status --porcelain -z", context), runs];

      try {
        expect(ask()).toEqual([expected, 1]);
        currentTime = 11000; // 4s after it ended
        expect(ask()).toEqual([expected, 1]);
        clearGitCache(); // leaves the cache on disk
        expect(ask()).toEqual([expected, 1]);
        currentTime = 13000; // 6s after it ended
        clearGitCache();
        expect(ask()).toEqual([expected, 2]);
      } finally {
        nowSpy.mockRestore();
        execSpy.mockRestore();
      }
    });
  });
});
