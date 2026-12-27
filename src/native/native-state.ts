/**
 * What `install` has to remember for `revert`: the status line that was selected before ours.
 * Codex's config.toml cannot hold it, and nothing else records it once ours is written there.
 */
import { existsSync, readFileSync } from "node:fs";
import type { Paths } from "../paths";
import type { Selection } from "./registration";

export interface NativeState {
  readonly version: 1;
  readonly previous: Selection | null;
}

function isSelection(value: unknown): value is Selection {
  if (value === "default") return true;
  const { server, tool } = (value ?? {}) as { server?: unknown; tool?: unknown };
  return typeof server === "string" && typeof tool === "string";
}

/** The file that speaks for this Codex home: its own, or 0.27.0's shared one while it has none. */
export const stateFileToRead = ({ nativeStateFile, sharedStateFile }: Paths): string =>
  existsSync(nativeStateFile) ? nativeStateFile : sharedStateFile;

/** Null when missing or damaged. */
export function readNativeState(file: string): NativeState | null {
  try {
    const { version, previous } = JSON.parse(readFileSync(file, "utf8")) as { version?: unknown; previous?: unknown };
    if (version !== 1 || !(previous === null || isSelection(previous))) return null;
    return { version, previous };
  } catch {
    return null;
  }
}
