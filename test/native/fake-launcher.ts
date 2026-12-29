import { linkSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { sq } from "../../src/sh";
import { tmpEnv } from "../helpers";

const { root } = tmpEnv();
const launcher = join(root, "codex");
const fake = resolve(import.meta.dir, "../fixtures/fake-codex.mjs");
writeFileSync(launcher, `#!/bin/sh\nexec ${sq(process.execPath)} ${sq(fake)} "$@"\n`, { mode: 0o555 });
process.once("exit", () => rmSync(root, { recursive: true, force: true }));

// macOS checks each new executable on first launch. Share only the script, never the home or state.
export function linkFakeCodex(path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  linkSync(launcher, path);
}
