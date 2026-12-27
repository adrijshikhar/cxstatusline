/**
 * What the commands of the patched-Codex era answer since 0.27.0. An old setup keeps calling
 * `hook` and `upgrade` until `cxstatusline install` has run, so those must never fail.
 */
import type { Env } from "../env";
import { hasPatchedSetup } from "../legacy/patched-setup";
import { resolvePaths } from "../paths";

export const MOVED = "cxstatusline no longer needs a patched Codex. Run `cxstatusline install` to move over.";

/**
 * What the bare `hook` prints, "" for nothing. Codex waits for it at every session start, so it
 * only looks at files, and a machine it cannot read has nothing to be told.
 */
export function hookReply(env: Env): string {
  try {
    return hasPatchedSetup(resolvePaths(env)) ? JSON.stringify({ systemMessage: MOVED }) : "";
  } catch {
    return "";
  }
}

const INSTALL = "Run `cxstatusline install` to show the footer in your own Codex.";
const PICK_VERSION =
  "cxstatusline uses the Codex you have, so install the version of Codex you want (0.178.0 or later), then run `cxstatusline install`.";
const SELF_UPDATE =
  "`cxstatusline update` updates cxstatusline itself; update Codex the way you installed it.";

const removed = (typed: string, instead: string): string =>
  `\`cxstatusline ${typed}\` was removed in 0.27.0. ${instead}`;

const isVersionFlag = (arg: string): boolean => arg === "--codex-version" || arg.startsWith("--codex-version=");

const UPDATE_FLAGS: readonly string[] = ["--compile", "--force", "-y", "--yes"];

function removedInstallFlag(flags: readonly string[]): string | null {
  if (flags.includes("--compile")) {
    return removed("install --compile", "Run `cxstatusline install`: it uses your own Codex, so nothing is compiled.");
  }
  return flags.some(isVersionFlag) ? removed("install --codex-version", PICK_VERSION) : null;
}

function removedUpdateFlag(flags: readonly string[]): string | null {
  if (flags.some(isVersionFlag)) return removed("update --codex-version", PICK_VERSION);
  const flag = flags.find((arg) => UPDATE_FLAGS.includes(arg));
  return flag ? removed(`update ${flag}`, SELF_UPDATE) : null;
}

/** The message for a removed command or flag, null when `argv` is not one. */
export function removedCommand(argv: readonly string[]): string | null {
  const [command, ...rest] = argv;
  switch (command) {
    case "patch":
      return removed("patch", `cxstatusline no longer builds Codex. ${INSTALL}`);
    case "policy":
      return removed("policy", "cxstatusline no longer rebuilds Codex, so update Codex whenever you like.");
    case "hook":
      if (rest[0] === "uninstall") return removed("hook uninstall", "Run `cxstatusline revert`, which takes the old hook out.");
      return rest[0] === "install" ? removed("hook install", `The footer needs no hook. ${INSTALL}`) : null;
    case "install":
      return removedInstallFlag(rest);
    case "update":
      return removedUpdateFlag(rest);
    default:
      return null;
  }
}
