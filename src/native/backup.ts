/**
 * A copy of the files cxstatusline is about to change, for the user to take back by hand.
 * shortcut: never restored by us and never pruned; prune when someone has many.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { Paths } from "../paths";

const folder = ({ stateDir }: Paths): string => join(stateDir, "backup");

/** The new folder, or null when there is nothing to copy. */
export function backUp(paths: Paths): string | null {
  const files = [join(paths.codexHome, "config.toml"), paths.hooksFile, paths.settingsFile].filter((file) => existsSync(file));
  if (files.length === 0) return null;
  const dir = join(folder(paths), new Date().toISOString().replaceAll(":", "-"));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const file of files) writeFileSync(join(dir, basename(file)), readFileSync(file), { mode: 0o600 });
  return dir;
}

/** For a message about a change that failed: where the newest copy is, "" when there is none. */
export function backupNote(paths: Paths): string {
  const newest = existsSync(folder(paths)) ? readdirSync(folder(paths)).sort().at(-1) : undefined;
  return newest === undefined ? "" : ` Your files from before are in ${join(folder(paths), newest)}.`;
}
