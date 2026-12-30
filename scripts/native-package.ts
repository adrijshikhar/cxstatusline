import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import pkg from "../package.json";

export const targets = {
  "darwin-arm64": "aarch64-apple-darwin", "darwin-x64": "x86_64-apple-darwin",
  "linux-arm64": "aarch64-unknown-linux-musl", "linux-x64": "x86_64-unknown-linux-musl",
  "win32-x64": "x86_64-pc-windows-msvc",
} as const;
export const platforms = Object.keys(targets);
export const host = `${process.platform}-${process.arch}`;
export const executable = (platform: string) => platform.startsWith("win32-") ? "cxstatusline.exe" : "cxstatusline";
export const relative = (platform: string) => `bin/${platform}/${executable(platform)}`;
export const digest = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
export interface RecordFile { platform: string; version: string; commit: string | null; sha256: string }
export function verify(record: RecordFile, platform: string, commit: string | null, path: string) {
  if (!platforms.includes(platform) || record.platform !== platform || record.version !== pkg.version ||
      record.commit !== commit || record.sha256 !== digest(path)) throw new Error(`Native artifact mismatch for ${platform}`);
}

/** Validate the linked output independently of the filename and CI matrix. */
export function assertExecutable(platform: string, file: Buffer): void {
  const arm = platform.endsWith("-arm64");
  const check = (ok: boolean) => { if (!ok) throw new Error("Wrong executable format or linkage for " + platform); };
  check(platforms.includes(platform) && file.length >= 64);
  if (platform.startsWith("darwin-")) {
    check(file.readUInt32LE() === 0xfeedfacf && file.readUInt32LE(4) === (arm ? 0x0100000c : 0x01000007)
      && file.readUInt32LE(12) === 2);
  } else if (platform.startsWith("win32-")) {
    const pe = file.readUInt32LE(60);
    check(file.readUInt16LE() === 0x5a4d && pe + 26 <= file.length && file.readUInt32LE(pe) === 0x4550
      && file.readUInt16LE(pe + 4) === 0x8664 && file.readUInt16LE(pe + 24) === 0x20b);
  } else {
    check(file.readUInt32BE() === 0x7f454c46 && file[4] === 2 && file[5] === 1 &&
      [2, 3].includes(file.readUInt16LE(16)) && file.readUInt16LE(18) === (arm ? 183 : 62));
    const offset = Number(file.readBigUInt64LE(32)), size = file.readUInt16LE(54), count = file.readUInt16LE(56);
    check(size === 56 && count > 0 && offset + count * size <= file.length);
    let load = false;
    for (let i = 0; i < count; i++) {
      const entry = offset + i * size;
      const type = file.readUInt32LE(entry);
      check(type !== 3); // PT_INTERP requires a host dynamic linker.
      if (type === 1) load = true;
      if (type !== 2) continue;
      const start = Number(file.readBigUInt64LE(entry + 8));
      const end = start + Number(file.readBigUInt64LE(entry + 32));
      check(end <= file.length);
      for (let j = start; j < end; j += 16) {
        const tag = file.readBigUInt64LE(j);
        if (!tag) break;
        check(tag !== 1n); // DT_NEEDED
      }
    }
    check(load);
  }
}
