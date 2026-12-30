// Read-only selection before the publish jobs receive credentials. A fresh pack
// can differ in archive metadata, so retries must use the original public bytes.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pkg from "../package.json";
import { platforms, relative, executable, digest } from "./native-package";
import { archive, formula } from "./release-assets";
import { assertPackageFiles } from "./check-package";

const tag = "v" + pkg.version;
const api = "https://api.github.com/repos/adrijshikhar/cxstatusline/releases";
const npm = `cxstatusline-${pkg.version}.tgz`;
const names = [...platforms.map(archive), "cxstatusline.rb", npm];
type Asset = { name: string; id: number; digest: string };
type Get = (url: string) => Promise<Response>;

async function metadata<T>(get: Get, url: string) {
  const response = await get(url);
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`Cannot check ${url} (HTTP ${response.status})`);
  const value = await response.json();
  if (!value || typeof value !== "object") throw new Error("Invalid publication metadata at " + url);
  return value as T;
}

function member(path: string, name: string) {
  const zip = path.endsWith(".zip");
  return execFileSync(zip ? "unzip" : "tar", [zip ? "-p" : "-xzOf", path, name], { maxBuffer: 128 << 20 });
}

function verifyPublished(dir: string, fresh: string, head: string, onNpm: boolean) {
  const checksums = new Map(names.map(name => [name, digest(join(dir, name))]));
  const sums = Array.from(checksums, ([name, sha]) => `${sha}  ${name}\n`).join("");
  if (sums !== readFileSync(join(dir, "SHA256SUMS"), "utf8") ||
      formula(checksums) !== readFileSync(join(dir, "cxstatusline.rb"), "utf8")) {
    throw new Error("Published checksums or Homebrew formula conflict with the release");
  }
  const tarball = join(dir, npm);
  const manifest = JSON.parse(member(tarball, "package/dist/manifest.json").toString());
  if (manifest.commit !== head || manifest.version !== pkg.version || manifest.dirty !== false ||
      manifest.binaries.length !== platforms.length) throw new Error("Published package provenance mismatch");
  platforms.forEach((platform, i) => {
    const binary = member(join(dir, archive(platform)), executable(platform));
    const record = manifest.binaries[i];
    if (record.platform !== platform || record.commit !== head || record.version !== pkg.version ||
        createHash("sha256").update(binary).digest("hex") !== record.sha256 ||
        !binary.equals(member(tarball, "package/dist/" + relative(platform)))) {
      throw new Error("Published native binary mismatch for " + platform);
    }
  });
  // Without a registry integrity match, only publish the previously uploaded
  // package if every member matches the verified build of this exact tag.
  if (!onNpm) {
    const files = execFileSync("tar", ["-tzf", tarball], { encoding: "utf8" }).trimEnd().split("\n");
    assertPackageFiles(files.map(file => file.replace(/^package\//, "")));
    for (const file of files) {
      if (!file.startsWith("package/") || !member(tarball, file).equals(member(join(fresh, npm), file))) {
        throw new Error("Published package differs from verified build at " + file);
      }
    }
  }
}

export async function selectRelease(fresh: string, existing: string, head: string, get: Get) {
  const release = await metadata<{ tag_name: string; assets: Asset[] }>(get, api + "/tags/" + tag);
  const registry = await metadata<{ dist: { integrity: string } }>(get, "https://registry.npmjs.org/cxstatusline/" + pkg.version);
  if (release && (release.tag_name !== tag || !Array.isArray(release.assets))) {
    throw new Error("Expected release metadata for " + tag);
  }
  const assets = release?.assets ?? [];
  const dir = assets.length ? existing : fresh;
  if (assets.length) {
    for (const name of [...names, "SHA256SUMS"]) {
      const asset = assets.find(a => a.name === name);
      if (!asset || !Number.isSafeInteger(asset.id)) {
        throw new Error(`Partial release: restore ${name} from the original verified artifact before retrying`);
      }
      const response = await get(api + "/assets/" + asset.id);
      if (!response.ok) throw new Error("Cannot retrieve published " + name);
      const file = join(dir, name);
      writeFileSync(file, new Uint8Array(await response.arrayBuffer()), { flag: "wx" });
      if (asset.digest !== "sha256:" + digest(file)) throw new Error("GitHub digest mismatch for " + name);
    }
  }
  if (registry) {
    const integrity = "sha512-" + createHash("sha512").update(readFileSync(join(dir, npm))).digest("base64");
    if (registry.dist.integrity !== integrity) throw new Error("npm integrity mismatch for " + npm);
  }
  if (assets.length) verifyPublished(dir, fresh, head, !!registry);
  return { dir, upload: !assets.length, publish: !registry };
}

if (import.meta.main) {
  const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const plan = await selectRelease(process.argv[2]!, process.argv[3]!, head, url => fetch(url, {
    headers: url.startsWith(api + "/") ? {
      Authorization: "Bearer " + process.env.GH_TOKEN,
      Accept: url.includes("/assets/") ? "application/octet-stream" : "application/vnd.github+json",
    } : {},
    signal: AbortSignal.timeout(60_000),
  }));
  appendFileSync(process.env.GITHUB_OUTPUT!, `dir=${plan.dir}\nupload=${plan.upload}\npublish=${plan.publish}\n`);
}
