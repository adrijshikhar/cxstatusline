/**
 * The user's settings for a process that lives for hours: each footer read sees the latest good
 * file without reading it again while it is unchanged. It never writes: the file is the user's.
 */
import { readFileSync, statSync } from "node:fs";
import { DEFAULT_SETTINGS, type Settings } from "../types/Settings";
import { parseSettings } from "../utils/config";

export function settingsReader(file: string): () => Settings {
  let settings = DEFAULT_SETTINGS;
  let seen: string | undefined;
  return () => {
    try {
      const { ino, mtimeMs, size } = statSync(file);
      const stamp = `${ino}:${mtimeMs}:${size}`;
      if (stamp !== seen) {
        const parsed = parseSettings(readFileSync(file, "utf8"));
        // An editor may be half way through a save: what was good stays.
        if (!parsed.error) settings = parsed.settings;
        seen = stamp;
      }
    } catch {
      // Gone or unreadable: the last good settings, and another try at the next read.
      seen = undefined;
    }
    return settings;
  };
}
