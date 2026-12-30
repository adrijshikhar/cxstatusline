/** One self-contained pair of reads per layout. Never read settings from the caller's home. */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { draw } from "./provider-render-cases";

process.env.TZ = "UTC";
process.env.LC_ALL = "en_US.UTF-8";
const home = mkdtempSync(join(tmpdir(), "footer-cases-"));
try {
  const snapshot = JSON.parse(readFileSync(join(import.meta.dir, "../fixtures/codex-snapshot-0.180.0.json"), "utf8"));
  for (const layout of Object.values(draw(home, snapshot))) console.log(JSON.stringify(layout));
} finally {
  rmSync(home, { recursive: true, force: true });
}
