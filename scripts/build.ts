import { readFileSync, chmodSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { buildBundles } from "./bundles";
import { bundledLicenses } from "./licenses";
import { assertReleaseProvenance, sourceProvenance } from "./provenance";

const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
const provenance = sourceProvenance((args) => {
  const r = spawnSync("git", [...args], { encoding: "utf8" });
  return { status: r.status, stdout: r.stdout ?? "" };
});
if (process.env.CXSTATUSLINE_RELEASE_BUILD === "1") {
  try {
    assertReleaseProvenance(provenance);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
const inputs = await buildBundles("dist", {
  CXSTATUSLINE_VERSION: JSON.stringify(pkg.version),
  CXSTATUSLINE_SOURCE_COMMIT: JSON.stringify(provenance.commit),
});
chmodSync("dist/cxstatusline.js", 0o755);
writeFileSync("dist/THIRD_PARTY_LICENSES.txt", bundledLicenses(inputs, process.cwd()));
console.log(`built dist/cxstatusline.js, main.js and provider.js (${pkg.version}, ${provenance.commit ?? "no source commit"}${provenance.dirty ? ", dirty" : ""})`);
