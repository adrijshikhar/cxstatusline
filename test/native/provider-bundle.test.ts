/** What dist/provider.js is made of, and that leaving the editor out changes nothing it draws. */
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildBundles, buildFooterBundle } from "../../scripts/bundles";
import { WIDGET_MANIFEST } from "../../src/utils/widget-manifest";
import { draw, openEditor } from "./provider-render-cases";

setDefaultTimeout(60_000);

const NODE = Bun.which("node")!;
const FIXTURE = join(import.meta.dir, "..", "fixtures", "codex-snapshot-0.180.0.json");
// A module Bun marks in the bundle for each file it put in: these are the editor's libraries.
const EDITOR_MODULE = /^\/\/ node_modules\/(ink[^/]*|react[^/]*|yoga-layout|scheduler)\//m;

let buildDir = "";
let inputs: string[] = [];

beforeAll(async () => {
  buildDir = mkdtempSync(join(tmpdir(), "cxstatusline-bundle-"));
  writeFileSync(join(buildDir, "package.json"), '{"type":"module"}');
  inputs = await buildBundles(buildDir, {});
  await buildFooterBundle(join(import.meta.dir, "provider-render-cases.ts"), buildDir, "cases.js", {});
});
afterAll(() => rmSync(buildDir, { recursive: true, force: true }));

const bundle = (name: string) => readFileSync(join(buildDir, name), "utf8");

/** Runs a script under Node against the bundle built as the provider is, and reads its JSON. */
function fromBuild(script: string): any {
  const cases = JSON.stringify(pathToFileURL(join(buildDir, "cases.js")).href);
  const result = spawnSync(NODE, ["--input-type=module", "-e", `import * as cases from ${cases};${script}`], {
    env: { HOME: buildDir },
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.status !== 0) throw new Error(result.stderr);
  return JSON.parse(result.stdout);
}

describe("dist/provider.js", () => {
  it("holds no ink or React code, which main.js does", () => {
    expect(bundle("main.js")).toMatch(EDITOR_MODULE);
    expect(bundle("provider.js")).not.toMatch(EDITOR_MODULE);
    expect(bundle("provider.js")).not.toContain("react.element");
    expect(bundle("cases.js")).not.toMatch(EDITOR_MODULE);
  });

  it("draws every widget, Powerline and gradients exactly as the source does", () => {
    const snapshot = JSON.parse(readFileSync(FIXTURE, "utf8"));
    const source = draw(join(buildDir, "source"), snapshot);
    const built = fromBuild(
      `console.log(JSON.stringify(cases.draw(${JSON.stringify(join(buildDir, "built"))}, ${JSON.stringify(snapshot)})));`,
    );
    for (const { type } of WIDGET_MANIFEST) {
      expect(built).toHaveProperty([type]);
      expect(built[type].reads).toHaveLength(2);
    }
    expect(Object.keys(built)).toHaveLength(WIDGET_MANIFEST.length + 6);
    expect(built).toEqual(source);
  });

  it("fails loudly when something reaches for the editor", () => {
    expect(openEditor()).toBe("drew an editor");
    expect(fromBuild("console.log(JSON.stringify(cases.openEditor()));")).toStartWith("the footer process has no ");
  });

  it("is covered by the licences of what was bundled", () => {
    for (const name of ["ink", "react", "zod", "chalk"]) {
      expect(inputs.some((input) => input.includes(`node_modules/${name}/`))).toBe(true);
    }
  });
});
