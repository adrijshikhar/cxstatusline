/** The background server's files as Codex leaves them once a patched Codex has started it. */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Paths } from "../../src/paths";

export function daemonCopy({ codexHome }: Paths) {
  const root = join(codexHome, "packages", "app-server-daemon");
  const release = join(root, "releases", "0.165.0-aarch64-apple-darwin");
  const current = join(root, "current");
  mkdirSync(join(release, "bin"), { recursive: true });
  writeFileSync(join(release, "bin", "codex"), "");
  writeFileSync(join(release, "installation.json"), JSON.stringify({ provenance: { cxVersion: "0.11.0" } }));
  symlinkSync(release, current);
  return { root, release, current };
}
