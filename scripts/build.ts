import { chmodSync, copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { cargoLicenses } from "./licenses";
import { assertReleaseProvenance, sourceProvenance } from "./provenance";
import { assertExecutable, digest, executable, host, platforms, relative, targets, verify, type RecordFile } from "./native-package";
import pkg from "../package.json";

const source = sourceProvenance((args) => {
  const r = spawnSync("git", [...args], { encoding: "utf8" });
  return { status: r.status, stdout: r.stdout ?? "" };
});
const release = process.env.CXSTATUSLINE_RELEASE_BUILD === "1";
const incoming = process.env.CX_NATIVE_ARTIFACTS;
const output = process.env.CX_NATIVE_OUTPUT;
const commit = source.commit;
const platform = process.env.CX_NATIVE_TARGET ?? host;
if (release || incoming || output) assertReleaseProvenance(source);
if (release && !incoming) throw new Error("Release requires the complete native artifact set");
if (!platforms.includes(platform)) throw new Error("Unsupported target " + platform);

function build(): string {
  const target = output ? targets[platform as keyof typeof targets] : "";
  execFileSync("cargo", ["build", "--locked", "--release", "--manifest-path", "rust/provider/Cargo.toml",
    ...(target ? ["--target", target] : [])], { stdio: "inherit" });
  return join(process.env.CARGO_TARGET_DIR || "rust/provider/target", target, "release", executable(platform));
}

if (output) {
  const path = build();
  assertExecutable(platform, readFileSync(path));
  mkdirSync(output, { recursive: true });
  copyFileSync(path, join(output, executable(platform)));
  writeFileSync(join(output, "record.json"), JSON.stringify({ version: pkg.version, commit, platform, sha256: digest(path) }));
} else {
  const entries = (incoming ? platforms : [host]).map(platform => {
    const dir = incoming ? join(incoming, "native-" + platform) : "";
    const path = incoming ? join(dir, executable(platform)) : build();
    const record: RecordFile = incoming ? JSON.parse(readFileSync(join(dir, "record.json"), "utf8"))
      : { version: pkg.version, commit, platform, sha256: digest(path) };
    verify(record, platform, commit, path);
    if (incoming) assertExecutable(platform, readFileSync(path));
    return { path, record };
  });
  const licenses = cargoLicenses();
  // Retire only the two obsolete JS bundles. Install each replacement by rename
  // so a linked checkout can be rebuilt while the old binary is still running.
  const names = entries.map(({ record }) => record.platform);
  for (const name of platforms) if (!names.includes(name)) rmSync(join("dist/bin", name), { recursive: true, force: true });
  for (const { path, record } of entries) {
    const to = join("dist", relative(record.platform));
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(path, to + ".new");
    chmodSync(to + ".new", 0o755);
    renameSync(to + ".new", to);
  }
  writeFileSync("dist/THIRD_PARTY_LICENSES.txt", licenses);
  writeFileSync("dist/manifest.json", JSON.stringify({ ...source, version: pkg.version, binaries: entries.map(e => e.record) }, null, 2) + "\n");
  // The Unix launcher is ready even if a package manager disables scripts.
  // npm on Windows selects the batch launcher in preinstall before linking.
  const cases = entries.map(({ record }) => `  ${record.platform}) expected=${record.sha256} ;;`).join("\n");
  const shell = readFileSync("scripts/launcher.sh", "utf8").replaceAll("\r\n", "\n");
  writeFileSync("dist/cxstatusline.cmd.new", shell.replace("  # BUILD_DIGESTS", cases));
  chmodSync("dist/cxstatusline.cmd.new", 0o755);
  renameSync("dist/cxstatusline.cmd.new", "dist/cxstatusline.cmd");
  copyFileSync("scripts/launcher.js", "dist/cxstatusline.js.new");
  chmodSync("dist/cxstatusline.js.new", 0o755);
  renameSync("dist/cxstatusline.js.new", "dist/cxstatusline.js");
  for (const name of ["main.js", "provider.js"]) rmSync(join("dist", name), { force: true });
  console.log(`Built cxstatusline ${pkg.version} (${commit ?? "no source commit"}): ${names.join(", ")}`);
}
