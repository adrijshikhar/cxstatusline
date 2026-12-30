import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import pkg from "../package.json";
import { assertExecutable, digest, executable, platforms, relative, verify, type RecordFile } from "./native-package";

export const archive = (platform: string) =>
  `cxstatusline-${pkg.version}-${platform}.${platform === "win32-x64" ? "zip" : "tar.gz"}`;

function formula(checksums: Map<string,string>): string {
  function platform(os: string, cpu: string) {
    const name = archive(`${os}-${cpu}`);
    const sha = checksums.get(name);
    if (!sha) throw new Error("Missing " + name);
    return `    on_${cpu === "x64" ? "intel" : "arm"} do
      url "https://github.com/adrijshikhar/cxstatusline/releases/download/v#{version}/${name.replace(pkg.version, "#{version}")}"
      sha256 "${sha}"
    end`;
  }
  return `class Cxstatusline < Formula
  desc "Customizable statusline for OpenAI Codex CLI"
  homepage "https://cxstatusline.adrijshikhar.dev"
  version "${pkg.version}"
  license "MIT"

  on_macos do
${platform("darwin", "arm64")}
${platform("darwin", "x64")}
  end

  on_linux do
${platform("linux", "arm64")}
${platform("linux", "x64")}
  end

  def install
    bin.install "cxstatusline"
  end

  test do
    assert_equal "cxstatusline #{version}", shell_output("#{bin}/cxstatusline --version").strip
  end
end
`;
}

// Run against the already verified, composed npm build. Never recompile here.
export function pack(directory: string) {
  const out = resolve(directory);
  const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const manifest = JSON.parse(readFileSync("dist/manifest.json", "utf8"));
  if (manifest.commit !== head || manifest.dirty || manifest.version !== pkg.version ||
      manifest.binaries.length !== platforms.length || !/^\d+\.\d+\.\d+(-[\w.-]+)?(\+[\w.-]+)?$/.test(pkg.version)) {
    throw new Error("Expected a complete clean native build at HEAD");
  }
  mkdirSync(out);
  const checksums = new Map<string, string>();
  const stage = mkdtempSync(join(tmpdir(), "cx-assets-"));
  try {
    const notices = ["LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.md", "THIRD_PARTY_LICENSES.txt"];
    for (const name of notices) copyFileSync(name === "THIRD_PARTY_LICENSES.txt" ? "dist/" + name : name, join(stage, name));
    for (const [index, platform] of platforms.entries()) {
      const source = join("dist", relative(platform));
      const record: RecordFile = manifest.binaries[index];
      verify(record, platform, head, source);
      assertExecutable(platform, readFileSync(source));
      const binary = executable(platform);
      copyFileSync(source, join(stage, binary));
      const path = join(out, archive(platform));
      const options = { cwd: stage, env: { ...process.env, COPYFILE_DISABLE: "1" } };
      const windows = platform === "win32-x64";
      if (windows) execFileSync("zip", ["-qX", path, binary, ...notices], options);
      else execFileSync("tar", ["-czf", path, binary, ...notices], options);
      const extracted = execFileSync(windows ? "unzip" : "tar", [windows ? "-p" : "-xzOf", path, binary], { maxBuffer: 128 << 20 });
      if (!extracted.equals(readFileSync(source))) throw new Error("Damaged archive for " + platform);
      checksums.set(archive(platform), digest(path));
    }
    writeFileSync(join(out, "cxstatusline.rb"), formula(checksums));
    checksums.set("cxstatusline.rb", digest(join(out, "cxstatusline.rb")));
    writeFileSync(join(out, "SHA256SUMS"), Array.from(checksums, ([name, sha]) => `${sha}  ${name}\n`).join(""));
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (import.meta.main) pack(process.argv[2]!);
