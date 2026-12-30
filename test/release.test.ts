import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { version } from "../package.json";

test("publication accepts only stable version tags before starting any builds", () => {
  const workflow = readFileSync(".github/workflows/publish.yml", "utf8");
  const guard = workflow.match(/^ +\[\[ "\$GITHUB_REF_NAME" =~ (.*) \]\]$/m)?.[1];
  if (!guard) throw new Error("missing tag gate");
  const accepts = (tag: string) => new RegExp(guard).test(tag);
  expect(accepts("v" + version)).toBe(true);
  expect(accepts("v" + version + "-rc.1")).toBe(false);
  expect(accepts("v" + version + "+build")).toBe(false);
});
