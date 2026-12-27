import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import * as childProcess from "child_process";
import { SettingsSchema } from "../src/types/Settings";
import { canDetectTerminalWidth, getTerminalWidth, resetTerminalWidthCache } from "../src/utils/terminal";

const NAMES = ["CXSTATUSLINE_WIDTH", "CCSTATUSLINE_WIDTH", "COLUMNS"] as const;

describe("terminal width", () => {
  let saved: (string | undefined)[] = [];
  let probed = 100;
  let time = 1_000_000;
  let spies: { mockRestore(): void }[] = [];

  beforeEach(() => {
    saved = NAMES.map((name) => process.env[name]);
    for (const name of NAMES) delete process.env[name];
    resetTerminalWidthCache();
    probed = 100;
    const probe = (file: string, args?: readonly string[]) => {
      if (file === "tput") return `${probed}\n`;
      if (file === "ps") return args?.includes("ppid=") ? "9999\n" : "ttys001\n";
      if (file === "stty") return `24 ${probed}\n`;
      throw new Error(`Unexpected command: ${file}`);
    };
    spies = [
      spyOn(childProcess, "execFileSync").mockImplementation(probe as never),
      spyOn(Date, "now").mockImplementation(() => time),
    ];
  });
  afterEach(() => {
    for (const spy of spies) spy.mockRestore();
    NAMES.forEach((name, i) => {
      if (saved[i] === undefined) delete process.env[name];
      else process.env[name] = saved[i];
    });
    resetTerminalWidthCache();
  });

  it.each([
    [{ CXSTATUSLINE_WIDTH: "180", CCSTATUSLINE_WIDTH: "120", COLUMNS: "110" }, 180],
    [{ CCSTATUSLINE_WIDTH: "135", COLUMNS: "110" }, 135],
    [{ COLUMNS: "110" }, 110],
    [{ COLUMNS: "invalid" }, 100],
    [{ COLUMNS: "0" }, 100],
  ])("with %j it is %d", (env, width) => {
    Object.assign(process.env, env);
    expect(getTerminalWidth()).toBe(width);
  });

  it("is measured again after the TTL, after a reset, or each time with a TTL of 0", () => {
    expect(getTerminalWidth({ ttlSeconds: 5 })).toBe(100);
    probed = 130;
    time += 5_000;
    expect(getTerminalWidth({ ttlSeconds: 5 })).toBe(100);
    time += 1;
    expect(getTerminalWidth({ ttlSeconds: 5 })).toBe(130);
    probed = 160;
    expect(getTerminalWidth({ ttlSeconds: 0 })).toBe(160);
    probed = 190;
    expect(getTerminalWidth()).toBe(160);
    resetTerminalWidthCache();
    expect(getTerminalWidth()).toBe(190);
  });

  it("its TTL in the settings is 5 seconds, and may be 0 to 300", () => {
    const ttl = (terminalWidthCacheTtlSeconds?: number) => SettingsSchema.safeParse({ terminalWidthCacheTtlSeconds }).data?.terminalWidthCacheTtlSeconds;
    expect([ttl(), ttl(0), ttl(300), ttl(-1), ttl(301)]).toEqual([5, 0, 300, undefined, undefined]);
  });

  it("reports canDetectTerminalWidth based on getTerminalWidth", () => {
    const original = process.env.CXSTATUSLINE_WIDTH;
    try {
      process.env.CXSTATUSLINE_WIDTH = "120";
      expect(canDetectTerminalWidth()).toBe(true);
    } finally {
      if (original === undefined) delete process.env.CXSTATUSLINE_WIDTH;
      else process.env.CXSTATUSLINE_WIDTH = original;
    }
  });
});
