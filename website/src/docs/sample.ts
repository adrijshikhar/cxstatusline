/** The values every example in the docs is drawn with. Nothing here comes from the reader's computer. */
import type { RenderContext } from "../../../src/types/RenderContext";
import { previewText } from "../../../src/widgets/CustomCommand";
import { SAMPLE_COMMAND } from "./your-footer";

const now = new Date("2026-12-27T15:30:00Z");
const inHours = (hours: number): string => new Date(now.getTime() + hours * 3_600_000).toISOString();
const session = {
  id: "0192a7f0-6c3e", cwd: "/Users/you/code/shop", project_root: "/Users/you/code/shop", permissions: "workspace-write",
  run_state: "ready", codex_version: "0.180.0", started_at: inHours(-1.2), thread_title: "Checkout bug",
};
const reset = { fiveHour: inHours(2.5), weekly: inHours(55.8) };

const changes = { additions: 42, deletions: 10 };
// A page runs no commands: it shows what the sample would say, and the editor's preview for any other.
const background: NonNullable<RenderContext["background"]> = {
  git: () => null,
  changes: () => changes,
  command: (item) => ({ status: 0, signal: null, stdout: item.commandPath === SAMPLE_COMMAND ? "staging" : previewText(item), timedOut: false }),
};

const SAMPLE: RenderContext = {
  data: {
    payload_version: 1,
    model: { name: "GPT-5.6 Terra", reasoning: "high" },
    git: { branch: "feat/live-docs", changes, pr: 282 },
    usage: {
      context_used: 0.25, context_remaining: 0.75, context_tokens: 64_500, context_window: 258_000,
      input_tokens: 84_200, output_tokens: 12_500, cached_input_tokens: 61_000,
      five_hour: { used: 0.31, resets_at: reset.fiveHour }, weekly: { used: 0.12, resets_at: reset.weekly },
    },
    session,
  },
  now,
  terminalWidth: null,
  memoryUsage: { used: 12.2 * 2 ** 30, total: 24 * 2 ** 30 },
  usageData: { fiveHourUsage: 31, fiveHourResetAt: reset.fiveHour, weeklyUsage: 12, weeklyResetAt: reset.weekly },
  isPreview: false,
  background,
};

/** When a widget may have nothing to show. */
export type Situation = "no-git" | "no-data";

const { git: _git, usage: _usage, ...rest } = SAMPLE.data;
const { cwd: _cwd, project_root: _root, ...withoutFolder } = session;
const WITHOUT: Record<Situation, RenderContext> = {
  "no-git": { ...SAMPLE, background: { ...background, changes: () => null }, data: { ...rest, usage: SAMPLE.data.usage, session: withoutFolder } },
  "no-data": { ...SAMPLE, data: { ...rest, git: SAMPLE.data.git }, usageData: {} },
};

export const sample = (situation?: Situation): RenderContext => (situation ? WITHOUT[situation] : SAMPLE);
