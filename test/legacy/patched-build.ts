/** What the patched builds of 0.26 and earlier wrote on a machine, kept so the move away from it stays tested. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { HOOK_STATUS_MESSAGE, WRAPPER_MARKER, WRAPPER_MARKER_V2 } from "../../src/legacy/patched-setup";
import { sq } from "../../src/sh";

const launcherHead = (marker: string, cxBin: string): string[] => [
  "#!/bin/sh",
  marker,
  "# Managed by cxstatusline. `cxstatusline revert` restores stock Codex.",
  `if [ "$1" = "update" ]; then`,
  `  exec ${sq(cxBin)} upgrade`,
  "fi",
  `CXSTATUSLINE_COMMAND=${sq(`${sq(cxBin)} render`)}`,
  "export CXSTATUSLINE_COMMAND",
];

/** The `~/.local/bin/codex` launcher of the flat layout. */
export const wrapperScript = (patchedBin: string, cxBin: string): string =>
  [...launcherHead(WRAPPER_MARKER, cxBin), `exec ${sq(patchedBin)} "$@"`, ""].join("\n");

/** The launcher of the generation layout. */
export const generationWrapperScript = (currentGeneration: string, cxBin: string): string => [
  ...launcherHead(WRAPPER_MARKER_V2, cxBin),
  `generation=$(CDPATH= cd -P -- ${sq(currentGeneration)} && pwd -P) || exit 1`,
  `if [ -x "$generation/bin/codex" ]; then`,
  `  exec "$generation/bin/codex" "$@"`,
  "fi",
  `exec "$generation/codex" "$@"`,
  "",
].join("\n");

/** The SessionStart group it added to hooks.json. */
export const hookEntry = (cxBin: string) => ({
  hooks: [{ type: "command", command: `${sq(cxBin)} hook`, timeout: 10, statusMessage: HOOK_STATUS_MESSAGE }],
});

export function installHook(hooksFile: string, cxBin: string): void {
  const file = (existsSync(hooksFile) ? JSON.parse(readFileSync(hooksFile, "utf8")) : { hooks: {} }) as { hooks: { SessionStart?: unknown[] } };
  const SessionStart = [...(file.hooks.SessionStart ?? []), hookEntry(cxBin)];
  mkdirSync(dirname(hooksFile), { recursive: true });
  writeFileSync(hooksFile, `${JSON.stringify({ ...file, hooks: { ...file.hooks, SessionStart } }, null, 2)}\n`);
}
