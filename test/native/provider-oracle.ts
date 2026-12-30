/** Generate cases from the TypeScript implementation for the Rust parity example's stdin. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { toPayload, type LocalFacts } from "../../src/native/snapshot";
import { DEFAULT_SETTINGS } from "../../src/types/Settings";
import { parseSettings } from "../../src/utils/config";
import { WIDGET_MANIFEST } from "../../src/utils/widget-manifest";

const fixture = (name: string) => readFileSync(join(import.meta.dir, "../fixtures", name), "utf8");

const names: string[] = [];

function snapshotCase(name: string, snapshot: unknown, local: LocalFacts = {}) {
  names.push(name);
  console.log(JSON.stringify({ kind: "snapshot", name, snapshot, local, expected: toPayload(snapshot, local) }));
}

const recorded = JSON.parse(fixture("codex-snapshot-0.180.0.json"));
snapshotCase("stock", recorded);
snapshotCase("local facts", recorded, {
  branch: "feat/model", changes: { additions: 12, deletions: 3 }, pr: 4821,
  projectRoot: "/work", hostname: "host", startedAt: "2026-12-27T07:00:00.000Z",
});
snapshotCase("absent thread", null);
snapshotCase("invalid types", {
  account: { rate_limits: [null, { limit_id: "codex", primary_limit: { used_percent: "10" } }] },
  app: { cli_version: 180 },
  thread: { id: 0, name: [], agent: "ready", workspace: { cwd: 7 }, model: { display_name: {}, id: "fallback" } },
});
for (const field of ["other_input_tokens", "cache_write_input_tokens", "output_tokens"]) {
  const snapshot = structuredClone(recorded);
  delete snapshot.thread.usage.total[field];
  snapshotCase(`missing ${field}`, snapshot);
}
for (const percent of [0, 3, 25.5, 100, 105]) {
  snapshotCase(`usage ${percent}`, { thread: { usage: { context: { used_percentage: percent } } } });
}
for (const type of ["disabled", "external", "unknown"]) {
  snapshotCase(type, { thread: { permissions: { type } } });
}
for (const profile_id of [":workspace", ":read-only", ":custom"]) {
  for (const type of ["restricted", "unrestricted"]) {
    for (const network of ["enabled", "disabled"]) {
      const permissions = { type: "managed", profile_id, file_system: { type }, network };
      snapshotCase(`${profile_id} ${type} ${network}`, { thread: { permissions } });
    }
  }
}

// Check both sides of each window tolerance and the fallback order.
const minutes = [undefined, 284, 285, 315, 316, 9575, 9576, 10584, 10585];
for (const primary of minutes) {
  for (const secondary of minutes) {
    const entry = {
      limit_id: "codex",
      primary_limit: primary && { window_minutes: primary, used_percent: 10, resets_at: 0 },
      secondary_limit: secondary && { window_minutes: secondary, used_percent: 20, resets_at: 1e20 },
    };
    snapshotCase(`windows ${primary}/${secondary}`, { account: { rate_limits: [{ limit_id: "other" }, entry] } });
  }
}

function settingsCase(name: string, source: string) {
  const { settings, error } = parseSettings(source);
  names.push(name);
  console.log(JSON.stringify({ kind: "settings", name, source, expected: error === null ? settings : null }));
}

settingsCase("truncated", '{"version":');
settingsCase("defaults", JSON.stringify(DEFAULT_SETTINGS));
settingsCase("legacy layout", fixture("settings-v2-owner.json"));
const model = { id: "m", type: "model" };
for (const version of [undefined, 1, 2, 3, 4, "3"]) {
  const metadata = { hide: "zero, custom,zero", hideNoGit: "true", hideWhenEmpty: "true" };
  settingsCase(`schema ${version}`, JSON.stringify({ version, lines: [[{ ...model, hide: true, metadata }]] }));
}
for (const { type } of WIDGET_MANIFEST) {
  settingsCase(type, JSON.stringify({ version: 3, lines: [[{ id: type, type, unknown: true }]] }));
}
for (const options of [
  {}, null, [], { lines: [] }, { lines: [[]] }, { lines: [[], [], []] }, { lines: [[], [], [], []] },
  { lines: [[{ type: "model" }]] }, { lines: [[{ ...model, type: "unknown" }]] },
  { lines: [[{ ...model, dim: "parens", merge: "no-padding", timeout: -1 }]] },
  { lines: [[{ ...model, timeout: 1.5 }]] }, { lines: [[{ ...model, metadata: { hide: false } }]] },
  { compactThreshold: 0 }, { compactThreshold: 99 }, { terminalWidthCacheTtlSeconds: 301 },
  { powerline: { enabled: true, theme: "nord-aurora" } }, { flexMode: "invalid" }, { colorLevel: 4 },
]) {
  settingsCase(JSON.stringify(options), JSON.stringify(options));
}

// The trailer checks for missing, duplicated and truncated JSONL records.
const catalog = WIDGET_MANIFEST.map(({ type, create }) => {
  const widget = create();
  return { id: type, color: widget.getDefaultColor(), label: widget.getLabelPrefix?.({ type, id: type }) ?? "" };
});
console.log(JSON.stringify({ kind: "end", names, catalog }));
