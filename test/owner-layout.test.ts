import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { getVisibleText } from "../src/utils/ansi";
import { renderStatusLines } from "../src/utils/renderer";
import { parsePayload } from "../src/payload";
import { SettingsSchema } from "../src/types/Settings";
import { migrateSettings } from "../src/utils/migrations";

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

function renderFixture(settingsName: string, payloadName: string): string {
  const raw = JSON.parse(fixture(settingsName));
  const settings = SettingsSchema.parse(migrateSettings(raw).settings);
  const data = parsePayload(fixture(payloadName));
  return `${renderStatusLines(settings, {
    data,
    now: new Date("2026-09-02T12:00:00Z"),
    terminalWidth: null,
    freeMemoryBytes: 2 * 1024 ** 3,
    usageData: {
      fiveHourUsage: data.usage?.five_hour?.used === undefined ? undefined : data.usage.five_hour.used * 100,
      fiveHourResetAt: data.usage?.five_hour?.resets_at,
      weeklyUsage: data.usage?.weekly?.used === undefined ? undefined : data.usage.weekly.used * 100,
      weeklyResetAt: data.usage?.weekly?.resets_at,
    },
    isPreview: false,
  }).join("\n")}\n`;
}

test("owner preset renders the retained three-row layout", () => {
  const rows = renderFixture("settings-v2-owner.json", "payload-v1.json");
  expect(rows.split("\n").filter(Boolean).map(getVisibleText)).toEqual([
    "Model: gpt-5-codex | Thinking: medium | Context: [███████░░░░░░░░░] 84k/200k (42%) | cwd: /Users/nemesis/Projects/my-projects/cxstatusline | ⎇ main | (+12,-3)",
    "Weekly: 8.0% | Session: 2hr | In: 90.3 t/s | Out: 1.7 t/s | Cached: 520.0k",
    "Mem: 2.0G | Session: dsl | Session ID: 0192a7f0-6c3e-7c1a-9b1e-3f5c2d1a0b9c | SB: ● | v0.152.1",
  ]);
});
