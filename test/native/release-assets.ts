// Offline smoke test against the actual five archives prepared by CI.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import pkg from "../../package.json";
import { archive } from "../../scripts/release-assets";
import { digest, host, platforms } from "../../scripts/native-package";

const assets = resolve(process.argv[2]!);
const script = readFileSync("website/public/install.sh");
const formula = readFileSync(join(assets, "cxstatusline.rb"), "utf8");
execFileSync("ruby", ["-c", join(assets, "cxstatusline.rb")]);
execFileSync("shasum", ["-a", "256", "-c", "SHA256SUMS"], { cwd: assets });
for (const platform of platforms) {
  const name = archive(platform);
  const sha = digest(join(assets, name));
  if (platform === "win32-x64") assert(!formula.includes(sha));
  else {
    assert(formula.includes(name.replace(pkg.version, "#{version}")));
    assert(formula.includes(`sha256 "${sha}"`));
  }
}

const root = mkdtempSync(join(tmpdir(), "cx release "));
const bin = join(root, ".local/bin");
const dest = join(bin, "cxstatusline");
const receipt = join(bin, ".cxstatusline.sha256");
const name = archive(host);
const asset = join(assets, name);
const sum = digest(asset);
const foreign = join(assets, archive(host === "darwin-arm64" ? "darwin-x64" : "darwin-arm64"));
const mock = (cmd: string, body: string) => writeFileSync(join(root, cmd), "#!/bin/sh\nset -eu\n" + body, { mode: 0o755 });
function install(success: boolean, sums = `${sum}  ${name}\n`, file = asset, stop = "") {
  writeFileSync(join(root, "sums"), sums);
  const result = spawnSync("/bin/sh", [], { input: script, encoding: "utf8", cwd: root,
    env: { PATH: root + ":/usr/bin:/bin", HOME: root, FILE: file, STOP: stop } });
  assert.equal(result.signal, null);
  assert.equal(result.status === 0, success, result.stderr);
}
try {
  const base = "https://github.com/adrijshikhar/cxstatusline/releases";
  mock("curl", `
while [ "$#" -gt 0 ]; do
  case "$1" in
    -o) shift; out=$1 ;;
    ${base}/latest) echo "${base}/tag/v${pkg.version}"; exit ;;
    ${base}/download/v${pkg.version}/SHA256SUMS) cp "$HOME/sums" "$out"; exit ;;
    ${base}/download/v${pkg.version}/${name}) cp "$FILE" "$out"; exit ;;
  esac
  shift
done
exit 1`);
  mock("mv", `
case "$STOP:$2" in before:*/cli|after:*/receipt) exit 1 ;; esac
exec /bin/mv "$@"`);
  mkdirSync(bin, { recursive: true });
  for (const sums of ["", "bad  " + name, "0".repeat(64) + "  " + name, (`${sum}  ${name}\n`).repeat(2)]) install(false, sums);
  install(false, `${digest(foreign)}  ${name}\n`, foreign);
  assert(!existsSync(dest));
  writeFileSync(dest, "#!/bin/sh\ntouch \"$HOME/ran\"\n", { mode: 0o755 });
  install(false);
  assert(!existsSync(join(root, "ran")));
  unlinkSync(dest);
  symlinkSync(asset, dest);
  install(false);
  unlinkSync(dest);
  symlinkSync(asset, receipt);
  install(false);
  unlinkSync(receipt);
  writeFileSync(receipt, sum + "\n");
  install(false);
  assert.equal(readFileSync(receipt, "utf8"), sum + "\n");
  unlinkSync(receipt);
  install(false, undefined, undefined, "before");
  assert(!existsSync(dest));
  assert(existsSync(receipt));
  install(true);
  const installed = digest(dest);
  assert.equal(execFileSync(dest, ["--version"], { encoding: "utf8", env: { HOME: root } }).trim(), `cxstatusline ${pkg.version}`);
  writeFileSync(dest, "unrelated");
  install(false);
  assert.equal(readFileSync(dest, "utf8"), "unrelated");
  for (const stop of ["before", "after"]) {
    writeFileSync(dest, "older installer-managed executable");
    chmodSync(dest, 0o755);
    const old = digest(dest);
    writeFileSync(receipt, old + "\n");
    install(false, undefined, undefined, stop);
    assert.equal(digest(dest), stop === "before" ? old : installed);
    const inode = statSync(dest).ino;
    install(true);
    assert.notEqual(statSync(dest).ino, inode);
    assert.equal(digest(dest), installed);
    assert.equal(readFileSync(receipt, "utf8"), installed + "\n");
  }
  console.log("Verified release archives, Homebrew formula and isolated installer");
} finally {
  rmSync(root, { recursive: true, force: true });
}
