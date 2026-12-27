/** Proves the harness against stock Codex. Run with `bun run test:live:harness`. */
import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createHome, isUnderTest, runCodex, stockCodex, type Home, type RunResult, type Step } from "./harness";

// CODEX_BIN names one binary, so there is only one version to prove.
const VERSIONS = process.env.CODEX_BIN ? ["CODEX_BIN"] : ["0.178.0", "0.180.0"];
const PROVIDER = join(import.meta.dir, "fixtures", "provider.ts");
const TIMEOUT = 45_000;
const MESSAGE: readonly Step[] = [
  { waitFor: "FIXTURE-FOOTER harness-env" },
  { shot: "ready" },
  { send: "hello there" },
  // Enter read together with the text is taken as part of a paste. A busy Codex reads late, so the
  // text has to be on the screen before the pause starts.
  { waitFor: "› hello there" },
  { pause: 400 },
  { send: "\r" },
  { waitFor: "Mock reply 1" },
  { waitGone: "esc to interrupt" },
];

/** The home is in the provider's arguments so that its process can be told from any other run's. */
const providerConfig = (home: Home): string => `
[tui]
status_line_provider = { server = "fixture", tool = "statusline" }
[mcp_servers.fixture]
command = ${JSON.stringify(process.execPath)}
args = ${JSON.stringify([PROVIDER, home.root])}
env_vars = ["FIXTURE_LABEL"]
`;

/** Asked of `ps` directly, so a harness that only claims to clean up does not pass. */
function mentioning(text: string): string[] {
  const out = Bun.spawnSync(["ps", "-A", "-ww", "-o", "args="]).stdout.toString();
  return out.split("\n").filter((line) => line.includes(text));
}

async function converse(version: string, daemon: boolean): Promise<{ result: RunResult; home: Home; codex: string }> {
  const codex = await stockCodex(version);
  const home = createHome({ short: daemon });
  try {
    const result = await runCodex({
      codex, home, daemon, columns: 100, rows: 30,
      config: providerConfig(home),
      env: { FIXTURE_LABEL: "harness-env" },
      steps: MESSAGE,
    });
    return { result, home, codex };
  } finally {
    await home.remove();
  }
}

function expectConversation({ result, home, codex }: { result: RunResult; home: Home; codex: string }): void {
  expect(result.failed).toBeUndefined();
  expect(result.ok).toBe(true);
  expect(result.screen).toContain("FIXTURE-FOOTER harness-env");
  expect(result.screen).toContain("Mock reply 1");
  expect(result.shots.ready).not.toContain("Mock reply");
  expect(result.requests.some((r) => !r.title && JSON.stringify(r.body).includes("hello there"))).toBe(true);
  expect(result.waits.map((w) => w.step)).toEqual(["waitFor FIXTURE-FOOTER harness-env", "waitFor › hello there", "waitFor Mock reply 1", "waitGone esc to interrupt"]);
  expect(result.processes.some((p) => p.includes(PROVIDER))).toBe(true);
  expect(result.processes.some(isUnderTest(codex))).toBe(true);
  expect(result.leftovers).toEqual([]);
  expect(mentioning(home.root)).toEqual([]);
  expect(existsSync(home.root)).toBe(false);
}

describe.each(VERSIONS)("stock Codex %s", (version) => {
  if (version !== "CODEX_BIN") {
    test.concurrent("is the version asked for", async () => {
      const out = Bun.spawnSync([await stockCodex(version), "--version"]).stdout.toString();
      expect(out.trim()).toBe(`codex-cli ${version}`);
    }, TIMEOUT);
  }

  test.concurrent("shows the footer and a mock answer without the background server", async () => {
    const run = await converse(version, false);
    expectConversation(run);
    expect(run.result.processes.filter((p) => p.includes("app-server"))).toEqual([]);
  }, TIMEOUT);

  test.concurrent("does the same through the background server and stops it", async () => {
    const run = await converse(version, true);
    expectConversation(run);
    expect(run.result.processes.some((p) => p.includes("app-server --listen"))).toBe(true);
  }, TIMEOUT);

  test.concurrent("resumes a conversation in a home the caller keeps", async () => {
    const codex = await stockCodex(version);
    const home = createHome();
    try {
      const shared = { codex, home, columns: 100, rows: 30, config: providerConfig(home), env: { FIXTURE_LABEL: "harness-env" } };
      await runCodex({ ...shared, steps: MESSAGE });
      const resumed = await runCodex({ ...shared, args: ["resume", "--last"], steps: [{ waitFor: "hello there" }, { waitFor: "Mock reply 1" }] });
      expect(resumed.failed).toBeUndefined();
      expect(resumed.requests.filter((r) => r.path.endsWith("/responses"))).toEqual([]);
      expect(resumed.leftovers).toEqual([]);
      expect(existsSync(home.root)).toBe(true);
    } finally {
      await home.remove();
    }
  }, TIMEOUT);

  test.concurrent("names the step that failed, and removes a home it made itself", async () => {
    const result = await runCodex({
      codex: await stockCodex(version), columns: 80, rows: 24,
      steps: [{ waitFor: "text that never appears", timeoutMs: 1500 }, { shot: "after" }],
    });
    expect(result.ok).toBe(false);
    expect(result.failed).toContain("waitFor text that never appears");
    expect(result.screen.trim()).not.toBe("");
    expect(result.shots).toEqual({});
    expect(result.leftovers).toEqual([]);
    expect(result.root).toContain("cxh-");
    expect(existsSync(result.root)).toBe(false);
  }, TIMEOUT);
});
