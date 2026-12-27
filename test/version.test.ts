import { describe, expect, test } from "bun:test";
import { compareSemver, parseCodexVersionOutput, parseSemver } from "../src/version";

const v = (s: string) => {
  const p = parseSemver(s);
  if (!p) throw new Error(`bad test version ${s}`);
  return p;
};

describe("parse", () => {
  test("parses release and prerelease", () => {
    expect(parseSemver("0.152.1")).toEqual({ major: 0, minor: 152, patch: 1, pre: null, raw: "0.152.1" });
    expect(parseSemver("0.152.0-alpha.7.2")?.pre).toBe("alpha.7.2");
    expect(parseSemver("rust-v0.152.1")).toBeNull();
    expect(parseSemver("")).toBeNull();
  });
  test("parses `codex --version` output", () => {
    expect(parseCodexVersionOutput("codex-cli 0.152.1\n")?.raw).toBe("0.152.1");
    expect(parseCodexVersionOutput("garbage")).toBeNull();
  });
});

describe("compareSemver", () => {
  test("orders numerically and puts prerelease below release", () => {
    expect(compareSemver(v("0.152.1"), v("0.153.0"))).toBe(-1);
    expect(compareSemver(v("0.153.0"), v("0.152.9"))).toBe(1);
    expect(compareSemver(v("0.152.1"), v("0.152.1"))).toBe(0);
    expect(compareSemver(v("0.153.0-alpha.1"), v("0.153.0"))).toBe(-1);
  });
});
