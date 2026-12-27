import { describe, expect, test } from "bun:test";
import { redact } from "../scripts/redact";

describe("redact", () => {
  test("strips classic, fine-grained and server tokens", () => {
    expect(redact(`ghp_${"A".repeat(36)} github_pat_${"B".repeat(30)} ghs_${"C".repeat(36)}`)).not.toMatch(
      /ghp_|github_pat_|ghs_/,
    );
  });

  test("strips Authorization headers", () => {
    expect(redact("Authorization: Bearer secretvalue")).not.toContain("secretvalue");
  });

  test("strips query strings from URLs but keeps the path", () => {
    const out = redact("fetch https://objects.example.com/a/b.tar.gz?X-Amz-Signature=deadbeef failed");
    expect(out).toContain("https://objects.example.com/a/b.tar.gz");
    expect(out).not.toContain("deadbeef");
  });

  test("leaves ordinary text alone", () => {
    expect(redact("cargo build failed at codex-tui")).toBe("cargo build failed at codex-tui");
  });
});
