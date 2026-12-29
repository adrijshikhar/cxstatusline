import { linkSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { sq } from "../../src/sh";
import { tmpEnv } from "../helpers";

const { root } = tmpEnv();
const launcher = join(root, "codex");
const fake = resolve(import.meta.dir, "../fixtures/fake-codex.mjs");
writeFileSync(launcher, `#!/bin/sh\nexec ${sq(process.execPath)} ${sq(fake)} "$@"\n`, { mode: 0o555 });
export const PATCHED_VERSION = "0.180.0";
const patched = join(root, "patched");
writeFileSync(patched, `#!/bin/sh
[ "$1" = --version ] && echo codex-cli ${PATCHED_VERSION} && exit 0
exec "\${0%/*}/stock" "$@"
`, { mode: 0o555 });
process.once("exit", () => rmSync(root, { recursive: true, force: true }));

// macOS checks each new executable on first launch. Share only the script, never the home or state.
export function linkFakeCodex(path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  linkSync(launcher, path);
}

// Each generation follows its own stock link, even when the script is shared.
export function linkPatchedCodex(generation: string, stock: string): void {
  const bin = join(generation, "bin");
  mkdirSync(bin, { recursive: true });
  symlinkSync(stock, join(bin, "stock"));
  linkSync(patched, join(bin, "codex"));
}
