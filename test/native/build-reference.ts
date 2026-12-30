// Only the parity suite needs the historical Node entry points.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildBundles } from "../../scripts/bundles";
import { version } from "../../package.json";

const out = resolve(import.meta.dir, "../../node_modules/.cache/cx-reference");
await buildBundles(out, {
  CXSTATUSLINE_VERSION: JSON.stringify(version),
});
writeFileSync(resolve(out, "package.json"), '{"type":"module"}');
