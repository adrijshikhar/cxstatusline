import { describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { settingsReader } from "../../src/native/settings-file";
import { CURRENT_VERSION, DEFAULT_SETTINGS } from "../../src/types/Settings";
import { tmpEnv } from "../helpers";

const settingsPath = (): string => join(tmpEnv().root, ".config", "cxstatusline", "settings.json");

const withText = (text: string) => ({ version: CURRENT_VERSION, lines: [[{ id: "a", type: "custom-text", customText: text }]] });

function write(file: string, content: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
}

const textOf = (read: ReturnType<typeof settingsReader>): string | undefined => read().lines[0]?.[0]?.customText;

describe("settingsReader", () => {
  it("gives the defaults for a missing file and leaves it missing", () => {
    const file = settingsPath();
    expect(settingsReader(file)()).toEqual(DEFAULT_SETTINGS);
    expect(existsSync(file)).toBe(false);
  });

  it("picks up a new file and each change to it", () => {
    const file = settingsPath();
    const read = settingsReader(file);
    read();
    write(file, withText("one"));
    expect(textOf(read)).toBe("one");
    write(file, withText("second"));
    expect(textOf(read)).toBe("second");
  });

  it("sees a change of the modification time or the inode alone", () => {
    const file = settingsPath();
    const read = settingsReader(file);
    const when = new Date("2026-01-01T00:00:00Z");
    write(file, withText("aaa"));
    utimesSync(file, when, when);
    expect(textOf(read)).toBe("aaa");

    write(file, withText("bbb"));
    utimesSync(file, when, new Date("2026-01-02T00:00:00Z"));
    expect(textOf(read)).toBe("bbb");

    const next = `${file}.next`;
    write(next, withText("ccc"));
    utimesSync(next, when, statSync(file).mtime);
    renameSync(next, file);
    expect(textOf(read)).toBe("ccc");
  });

  it("does not read the file again while it is unchanged", () => {
    const file = settingsPath();
    const read = settingsReader(file);
    write(file, withText("one"));
    expect(read()).toBe(read());
  });

  it("keeps the last good settings when the file turns invalid or disappears", () => {
    const file = settingsPath();
    const read = settingsReader(file);
    write(file, withText("good"));
    read();
    write(file, "{ not json");
    expect(textOf(read)).toBe("good");
    expect(readFileSync(file, "utf8")).toBe("{ not json");
    write(file, { version: CURRENT_VERSION, lines: [] });
    expect(textOf(read)).toBe("good");
    rmSync(file);
    expect(textOf(read)).toBe("good");
    expect(existsSync(file)).toBe(false);
    write(file, withText("back"));
    expect(textOf(read)).toBe("back");
  });

  it("gives the defaults when the file was never good", () => {
    const file = settingsPath();
    write(file, "{");
    expect(settingsReader(file)()).toEqual(DEFAULT_SETTINGS);
  });

  it("migrates an older version in memory only", () => {
    const file = settingsPath();
    const old = JSON.stringify({ version: 2, lines: [[{ id: "a", type: "custom-text", customText: "old" }]] });
    write(file, old);
    const read = settingsReader(file);
    expect(read().version).toBe(CURRENT_VERSION);
    expect(textOf(read)).toBe("old");
    expect(readFileSync(file, "utf8")).toBe(old);
  });
});
