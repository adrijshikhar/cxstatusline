/**
 * Release verification before publishing the npm package.
 *
 * Verifies that:
 * 1. The git tag matches v<package.json version>
 * 2. The compiled bundle dist/main.js contains the embedded source commit SHA
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const root = resolve(import.meta.dir, "..");

export interface ReleaseIdentityInput {
  readonly tag: string;
  readonly packageVersion: string;
  readonly headSha: string;
  readonly bundle: string;
}

export function assertReleaseIdentity(input: ReleaseIdentityInput): void {
  if (input.tag !== `v${input.packageVersion}`) {
    throw new Error(`tag ${input.tag} does not match package version v${input.packageVersion}`);
  }
  if (!input.bundle.includes(input.headSha)) {
    throw new Error(`bundle does not contain embedded source commit ${input.headSha}`);
  }
}

export function runCheck(args: string[]): void {
  const { values } = parseArgs({ args, options: { tag: { type: "string" }, sha: { type: "string" } } });
  if (!values.tag) throw new Error("--tag is required");
  if (!values.sha) throw new Error("--sha is required");

  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version?: unknown };
  if (typeof pkg.version !== "string") throw new Error("package.json has no version string");

  const bundlePath = join(root, "dist", "main.js");
  if (!existsSync(bundlePath)) throw new Error("dist/main.js does not exist; run build first");

  assertReleaseIdentity({ tag: values.tag, packageVersion: pkg.version, headSha: values.sha, bundle: readFileSync(bundlePath, "utf8") });
}

if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2);
  if (command !== "check") {
    console.error("usage: bun scripts/release-npm.ts check --tag <tag> --sha <sha>");
    process.exit(2);
  }
  try {
    runCheck(rest);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
