/**
 * Footers drawn from fixed facts and a fixed clock, so that a bundle built as dist/provider.js is
 * can be held to exactly what the source draws.
 */
import { join } from "node:path";
import type { ReadFacts } from "../../src/native/facts";
import { Footer } from "../../src/native/footer";
import { resolvePaths } from "../../src/paths";
import { DEFAULT_SETTINGS, type Settings } from "../../src/types/Settings";
import type { WidgetItem, WidgetType } from "../../src/types/Widget";
import { getWidget } from "../../src/utils/widgets";
import { WIDGET_MANIFEST } from "../../src/utils/widget-manifest";

const START = new Date("2026-12-27T06:00:00.000Z");

// Serializable responses shared by the TypeScript callbacks and the Rust example.
const FACTS = {
  git: { branch: "refs/heads/feat/footer", changes: { additions: 5, deletions: 2 } },
  command: { status: 0, signal: null, stdout: "from-command\n", timedOut: false },
  local: { hostname: "box", startedAt: "2026-12-27T04:30:00.000Z", projectRoot: "/work/my-repo", branch: "feat/footer", pr: 7 },
  memory: { used: 4 * 1024 ** 3, total: 16 * 1024 ** 3 },
  width: 200,
};

const ANSWERS: ReadFacts = {
  ...FACTS,
  source: {
    git: (args) => (args[0] === "symbolic-ref" ? FACTS.git.branch : null),
    changes: () => FACTS.git.changes,
    command: () => FACTS.command,
  },
};

function item(type: WidgetType, extra: Partial<WidgetItem> = {}): WidgetItem {
  return { id: type, type, customText: "my-text", customSymbol: "@", commandPath: "date", ...extra };
}

function layouts(): Record<string, Settings> {
  const of = (lines: WidgetItem[][], extra: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, ...extra, lines });
  const line = [item("model", { color: "cyan" }), item("git-branch", { color: "magenta" }), item("context-bar")];
  const single = Object.fromEntries(WIDGET_MANIFEST.map(({ type }) => [type, of([[item(type)]])]));
  return {
    ...single,
    default: DEFAULT_SETTINGS,
    "default without limits": DEFAULT_SETTINGS,
    "default without model": DEFAULT_SETTINGS,
    "flex and merge": of([[
      item("model", { rawValue: true }), item("custom-text", { merge: "no-padding", customText: " • 🦉" }),
      item("flex-separator"), item("tokens-output", { numberFormat: { style: "compact" } }),
    ]]),
    powerline: of([line, [item("version"), item("session-name")]], {
      powerline: { ...DEFAULT_SETTINGS.powerline, enabled: true, theme: "nord-aurora", autoAlign: true },
    }),
    "gradient widgets": of([[item("model", { color: "gradient:atlas" }), item("custom-text", { color: "gradient:FF0000-0000FF" })]]),
    "gradient line": of([line], { overrideForegroundColor: "gradient:rainbow", colorLevel: 3 }),
    "powerline gradient": of([line], {
      overrideForegroundColor: "gradient:rainbow",
      powerline: { ...DEFAULT_SETTINGS.powerline, enabled: true },
    }),
  };
}

/** The tree of each layout, drawn twice ten seconds apart so that the speeds have something to show. */
export function draw(home: string, snapshot: any) {
  return Object.fromEntries(
    Object.entries(layouts()).map(([name, settings]) => {
      let now = START;
      const failures: unknown[] = [];
      const footer = new Footer({
        settings: () => settings,
        facts: { read: () => ANSWERS },
        paths: resolvePaths({ HOME: join(home, name) }),
        now: () => now,
        onError: (error) => failures.push(error),
      });
      const input = name === "default without limits" ? { ...snapshot, account: { rate_limits: [] } } : snapshot;
      const thread = { ...input.thread, id: name };
      if (name === "default without model") delete thread.model;
      const read = (value: unknown) => ({ now: now.toISOString(), snapshot: value, expected: footer.render(value) });
      const first = read({ ...input, thread });
      now = new Date(START.getTime() + 10_000);
      const total = thread.usage.total;
      const usage = {
        ...thread.usage,
        total: { ...total, total_input_tokens: total.total_input_tokens + 2_000, output_tokens: total.output_tokens + 500 },
      };
      const second = read({ ...input, thread: { ...thread, usage } });
      if (failures.length > 0) throw failures[0];
      return [name, { kind: "render", name, settings, facts: FACTS, reads: [first, second] }] as const;
    }),
  );
}

/** What reaching for the editor gives. */
export function openEditor(): string {
  try {
    getWidget("custom-symbol").renderEditor!({ widget: item("custom-symbol"), onComplete: () => {}, onCancel: () => {} });
    return "drew an editor";
  } catch (error) {
    return (error as Error).message;
  }
}
