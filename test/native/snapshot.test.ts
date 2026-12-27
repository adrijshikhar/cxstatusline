import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { snapshotThread, toPayload, type LocalFacts } from "../../src/native/snapshot";
import { parsePayload } from "../../src/payload";

const FIXTURE = readFileSync(join(import.meta.dir, "../fixtures/codex-snapshot-0.180.0.json"), "utf8");
const fixture = () => JSON.parse(FIXTURE);
const ID = "01a2b617-55c8-71b0-9fdd-96fe19075e2d";

const FACTS: LocalFacts = {
  branch: "main",
  changes: { additions: 12, deletions: 3 },
  pr: 4821,
  projectRoot: "/work",
  hostname: "host",
  startedAt: "2026-12-27T07:00:00.000Z",
};

describe("toPayload", () => {
  it("maps the full fixture", () => {
    expect(toPayload(fixture(), {})).toStrictEqual({
      payload_version: 1,
      model: { name: "GPT-5.6 Terra", reasoning: "high" },
      usage: {
        context_used: 0.03,
        context_remaining: 0.97,
        context_tokens: 19300,
        context_window: 258400,
        used_tokens: 7300,
        input_tokens: 18600,
        output_tokens: 700,
        cached_input_tokens: 12000,
        five_hour: { used: 0.42, resets_at: "2026-12-27T08:08:59.000Z" },
        weekly: { used: 0.17, resets_at: "2026-12-29T13:42:19.000Z" },
      },
      session: {
        id: ID,
        cwd: "/work/project",
        approval_mode: "on-request",
        permissions: "workspace-write",
        run_state: "ready",
        codex_version: "0.180.0",
        thread_title: "hello there",
      },
    });
  });

  it("takes git and the local session fields from the local facts", () => {
    const result = toPayload(fixture(), FACTS);
    expect(result.git).toStrictEqual({ branch: "main", changes: { additions: 12, deletions: 3 }, pr: 4821 });
    expect(result.session).toMatchObject({
      project_root: "/work",
      hostname: "host",
      started_at: "2026-12-27T07:00:00.000Z",
    });
  });

  it("used_tokens is other_input_tokens + cache_write_input_tokens + output_tokens", () => {
    const snapshot = fixture();
    snapshot.thread.usage.total.cache_write_input_tokens = 5;
    expect(toPayload(snapshot, {}).usage?.used_tokens).toBe(7305);
  });

  it("leaves out used_tokens when one of its parts is missing", () => {
    const snapshot = fixture();
    delete snapshot.thread.usage.total.cache_write_input_tokens;
    expect(toPayload(snapshot, {}).usage).not.toHaveProperty("used_tokens");
  });

  it("leaves out what Codex left out", () => {
    expect(toPayload({ thread: { id: ID } }, {})).toStrictEqual({ payload_version: 1, session: { id: ID } });
  });

  it("names the model by its id when there is no display name", () => {
    const snapshot = fixture();
    delete snapshot.thread.model.display_name;
    expect(toPayload(snapshot, FACTS).model).toEqual({ name: "gpt-5.6-terra", reasoning: "high" });
  });

  it("survives anything", () => {
    const wrong = {
      account: { rate_limits: "none" },
      app: { cli_version: 180 },
      thread: {
        id: 1,
        name: [],
        agent: "ready",
        model: { display_name: {}, reasoning_level: false },
        workspace: { cwd: 7 },
        usage: {
          context: { context_window_size: "1", used_tokens: null, used_percentage: "3" },
          total: {
            total_input_tokens: "1",
            cache_read_input_tokens: {},
            cache_write_input_tokens: [],
            other_input_tokens: true,
            output_tokens: Number.NaN,
          },
        },
        approval: { policy: { granular: {} } },
        permissions: { type: 3, file_system: "restricted", network: 1, profile_id: 4 },
      },
    };
    const badWindow = { used_percent: "4", window_minutes: "300", resets_at: "soon" };
    const badLimits = [null, 1, { limit_id: "codex", primary_limit: badWindow, secondary_limit: 5 }];
    for (const snapshot of [undefined, null, [], "text", wrong, { account: { rate_limits: badLimits } }]) {
      expect(toPayload(snapshot, {})).toStrictEqual({ payload_version: 1 });
    }
  });

  it("leaves out a reset time no date can hold", () => {
    const snapshot = fixture();
    snapshot.account.rate_limits[0].primary_limit.resets_at = 1e20;
    expect(toPayload(snapshot, {}).usage?.five_hour).toStrictEqual({ used: 0.42 });
  });

  it("the result passes parsePayload(JSON.stringify(result)) unchanged", () => {
    const result = toPayload(fixture(), FACTS);
    expect(parsePayload(JSON.stringify(result))).toStrictEqual(result);
  });
});

describe("limit windows", () => {
  const window = (percent: number, minutes?: number) => ({ used_percent: percent, window_minutes: minutes });
  const limits = (primary?: object, secondary?: object, id = "codex") => {
    const entry = { limit_id: id, primary_limit: primary, secondary_limit: secondary };
    const usage = toPayload({ account: { rate_limits: [entry] } }, {}).usage;
    return { fiveHour: usage?.five_hour?.used, weekly: usage?.weekly?.used };
  };

  it("5-hour is the primary at 285 to 315 minutes", () => {
    for (const minutes of [285, 315]) {
      expect(limits(window(10, minutes), window(20, 300)).fiveHour).toBe(0.1);
    }
  });

  it("5-hour is else the secondary at 285 to 315 when a window is weekly", () => {
    for (const minutes of [285, 315]) {
      expect(limits(window(10, 10080), window(20, minutes)).fiveHour).toBe(0.2);
    }
    expect(limits(undefined, window(20, 300)).fiveHour).toBeUndefined();
  });

  it("5-hour is else a primary that is not weekly", () => {
    for (const minutes of [284, 316, 9575, 10585, undefined]) {
      expect(limits(window(10, minutes), window(20, 300)).fiveHour).toBe(0.1);
    }
  });

  it("5-hour is else a secondary that is not weekly when the primary is", () => {
    for (const minutes of [9576, 10584]) {
      expect(limits(window(10, minutes), window(20, 1440)).fiveHour).toBe(0.2);
      expect(limits(window(10, minutes), window(20, 10080)).fiveHour).toBeUndefined();
    }
  });

  it("weekly is the first weekly window", () => {
    for (const minutes of [9576, 10584]) {
      expect(limits(window(10, minutes), window(20, 10080)).weekly).toBe(0.1);
      expect(limits(window(10, 1440), window(20, minutes)).weekly).toBe(0.2);
    }
    expect(limits(window(10, 10080), window(20, 300)).weekly).toBe(0.1);
  });

  it("weekly is else the secondary", () => {
    for (const minutes of [9575, 10585]) {
      expect(limits(window(10, minutes), window(20, 1440)).weekly).toBe(0.2);
    }
    expect(limits(window(10, 300)).weekly).toBeUndefined();
  });

  it("only the codex entry counts", () => {
    expect(limits(window(10, 300), window(20, 10080), "other")).toEqual({ fiveHour: undefined, weekly: undefined });
    const rate_limits = [
      { limit_id: "other", primary_limit: window(90, 300) },
      { limit_id: "codex", primary_limit: window(10, 300) },
    ];
    expect(toPayload({ account: { rate_limits } }, {}).usage?.five_hour?.used).toBe(0.1);
  });
});

describe("permissions", () => {
  const map = (permissions: object) => toPayload({ thread: { permissions } }, {}).session?.permissions;
  const managed = (fileSystem: string, network: string, profile = ":workspace") =>
    map({ type: "managed", file_system: { type: fileSystem }, network, profile_id: profile });

  it("maps disabled and external", () => {
    expect(map({ type: "disabled" })).toBe("danger-full-access");
    expect(map({ type: "external" })).toBe("external-sandbox");
  });

  it("maps an unrestricted managed profile by its network", () => {
    expect(managed("unrestricted", "enabled")).toBe("danger-full-access");
    expect(managed("unrestricted", "restricted")).toBe("external-sandbox");
  });

  it("maps a restricted managed profile by its id", () => {
    expect(managed("restricted", "restricted", ":read-only")).toBe("read-only");
    expect(managed("restricted", "enabled", ":workspace")).toBe("workspace-write");
    expect(managed("restricted", "restricted", "mine")).toBeUndefined();
  });

  it("leaves out an unknown kind", () => {
    expect(map({ type: "other", profile_id: ":workspace" })).toBeUndefined();
    expect(managed("other", "enabled")).toBeUndefined();
  });
});

describe("snapshotThread", () => {
  it("reads the thread id and cwd", () => {
    expect(snapshotThread(fixture())).toStrictEqual({ id: ID, cwd: "/work/project" });
  });

  it("calls a thread without an id unknown", () => {
    for (const snapshot of [undefined, null, [], "text", { thread: { id: 4, workspace: { cwd: 4 } } }]) {
      expect(snapshotThread(snapshot)).toStrictEqual({ id: "unknown", cwd: undefined });
    }
  });
});
