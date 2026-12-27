import { describe, expect, test } from "bun:test";
import packageJson from "../../package.json";
import { MINIMUM_CODEX_VERSION, minimumNodeVersion, releaseVersion } from "./release-info";

describe("release-info", () => {
  test("reads the release version and Node requirement from package.json", () => {
    expect(releaseVersion).toBe(packageJson.version);
    expect(packageJson.engines.node).toBe(`>=${minimumNodeVersion}`);
  });

  test("supports Node.js 22 and newer", () => {
    expect(minimumNodeVersion).toBe("22");
  });

  test("states the oldest supported Codex", () => {
    expect(MINIMUM_CODEX_VERSION).toBe("0.178.0");
  });
});
