import { expect, test } from "bun:test";
import { version } from "../package.json";

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { archive, formula } from "../scripts/release-assets";
import { executable, platforms, relative } from "../scripts/native-package";
import { selectRelease } from "../scripts/publication";

test("publication accepts only stable version tags before starting any builds", () => {
  const workflow = readFileSync(".github/workflows/publish.yml", "utf8");
  const guard = workflow.match(/^ +\[\[ "\$GITHUB_REF_NAME" =~ (.*) \]\]$/m)?.[1];
  if (!guard) throw new Error("missing tag gate");
  const accepts = (tag: string) => new RegExp(guard).test(tag);
  expect(accepts("v" + version)).toBe(true);
  expect(accepts("v" + version + "-rc.1")).toBe(false);
  expect(accepts("v" + version + "+build")).toBe(false);
});

test("release replay selects original archives and npm bytes before a tap-only retry", async () => {
  const root = mkdtempSync(join(tmpdir(), "cx-publish-"));
  const head = "a".repeat(40);
  const npm = `cxstatusline-${version}.tgz`;
  const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");
  const original = new Map<string, Buffer>();
  const write = (path: string, data: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), data);
  };
  const pack = (name: string, ...members: string[]) => {
    const zip = name.endsWith(".zip");
    execFileSync(zip ? "zip" : "tar", [zip ? "-qX" : "-czf", name, ...members],
      { cwd: root, env: { PATH: process.env.PATH, COPYFILE_DISABLE: "1" } });
    original.set(name, readFileSync(join(root, name)));
  };
  try {
    const files = ["package.json", "README.md", "LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.md",
      "dist/cxstatusline.cmd", "dist/cxstatusline.js", "scripts/preinstall.cjs", "dist/THIRD_PARTY_LICENSES.txt"];
    for (const f of files) write("package/" + f, f);
    const binaries = platforms.map(platform => {
      const name = executable(platform);
      const path = "dist/" + relative(platform);
      write(name, platform);
      write("package/" + path, platform);
      files.push(path);
      pack(archive(platform), name);
      return { commit: head, version, platform, sha256: sha(Buffer.from(platform)) };
    });
    write("package/dist/manifest.json", JSON.stringify({ version, dirty: false, commit: head, binaries }));
    files.push("dist/manifest.json");
    const checksums = () => new Map([...original].map(([name, bytes]) => [name, sha(bytes)]));
    const ruby = formula(checksums());
    original.set("cxstatusline.rb", Buffer.from(ruby));
    pack(npm, ...files.map(f => "package/" + f));
    original.set("SHA256SUMS", Buffer.from([...checksums()].map(([k,v]) => v + "  " + k + "\n").join("")));
    const assets = [...original].map(([name, bytes], id) => ({ name, id, digest: "sha256:" + sha(bytes) }));
    let published = false;
    let integrity = "";
    const get = async (url: string): Promise<Response> => {
      const missing = () => new Response(null, { status: 404 });
      if (url.startsWith("https://registry.npmjs.org/")) return integrity ? Response.json({ dist: { integrity } }) : missing();
      if (url.endsWith("/tags/v" + version)) return published ? Response.json({ tag_name: "v" + version, assets }) : missing();
      const asset = assets[Number(url.split("/").at(-1))]!;
      return new Response(new Uint8Array(original.get(asset.name)!));
    };
    const plan = (commit = head) => selectRelease(root, mkdtempSync(join(root, "existing-")), commit, get);
    expect(await plan()).toEqual({ dir: root, upload: true, publish: true });
    published = true;
    expect(await plan()).toMatchObject({ upload: false, publish: true });
    integrity = "sha512-" + createHash("sha512").update(original.get(npm)!).digest("base64");
    write(npm, "a different rebuild");
    const retry = await plan();
    expect(retry).toMatchObject({ upload: false, publish: false });
    expect(readFileSync(join(retry.dir, "cxstatusline.rb"), "utf8")).toBe(ruby);
    for (const platform of platforms.slice(0, 4)) {
      expect(ruby).toContain(sha(readFileSync(join(retry.dir, archive(platform)))));
    }
    await expect(plan("b".repeat(40))).rejects.toThrow("provenance");
    const sums = assets.find(a => a.name === "SHA256SUMS")!;
    const intact = original.get(sums.name)!;
    const bad = Buffer.from("incomplete");
    original.set(sums.name, bad);
    sums.digest = "sha256:" + sha(bad);
    await expect(plan()).rejects.toThrow("Published checksums");
    original.set(sums.name, intact);
    sums.digest = "sha256:" + sha(intact);
    integrity = "sha512-wrong";
    await expect(plan()).rejects.toThrow("npm integrity");
    assets[0]!.digest = "sha256:wrong";
    await expect(plan()).rejects.toThrow("GitHub digest");
    assets.length = 1;
    assets[0]!.digest = "sha256:" + sha(original.get(assets[0]!.name)!);
    await expect(plan()).rejects.toThrow("Partial release");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
