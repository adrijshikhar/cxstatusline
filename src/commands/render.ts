import type { Env } from "../env";
import { resolvePaths } from "../paths";
import { type PayloadV1, PayloadError, parsePayload } from "../payload";
import type { RenderContext } from "../types/RenderContext";
import { getVisibleText, keepSgrOnly } from "../utils/ansi";
import { renderStatusLines } from "../utils/renderer";
import { loadSettings } from "../utils/config";

export interface RenderResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number;
}

export interface RenderDeps {
  readonly env: Env;
  readonly now: Date;
  readonly terminalWidth: number | null;
  readonly freeMemoryBytes: number;
  readonly memoryUsage?: { used: number; total: number };
}

/** The rate limits in the shape the usage widgets read. */
export function usageDataOf(payload: PayloadV1): NonNullable<RenderContext["usageData"]> {
  return {
    fiveHourUsage: payload.usage?.five_hour?.used === undefined ? undefined : payload.usage.five_hour.used * 100,
    fiveHourResetAt: payload.usage?.five_hour?.resets_at,
    weeklyUsage: payload.usage?.weekly?.used === undefined ? undefined : payload.usage.weekly.used * 100,
    weeklyResetAt: payload.usage?.weekly?.resets_at,
  };
}

/** stdin payload -> one to three lines. Exit 2 on a bad payload with nothing on stdout. */
export async function runRender(stdin: string, deps: RenderDeps): Promise<RenderResult> {
  const warnings: string[] = [];
  const warn = (m: string): void => {
    warnings.push(`cxstatusline: ${m}\n`);
  };
  try {
    let rawData: Record<string, unknown> | undefined;
    try {
      const parsed = JSON.parse(stdin);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        rawData = parsed as Record<string, unknown>;
      }
    } catch {
      // payload parser will handle malformed JSON
    }
    const payload = parsePayload(stdin);
    const paths = resolvePaths(deps.env);
    const loaded = await loadSettings(paths.settingsFile);
    if (loaded.error) warn(`${loaded.error}; using defaults`);
    const rows = renderStatusLines(loaded.settings, {
      data: payload,
      rawData,
      now: deps.now,
      terminalWidth: deps.terminalWidth,
      freeMemoryBytes: deps.freeMemoryBytes,
      memoryUsage: deps.memoryUsage ?? { used: deps.freeMemoryBytes, total: deps.freeMemoryBytes },
      usageData: usageDataOf(payload),
      isPreview: false,
      commandCacheDir: paths.commandCacheDir,
    }).map((row) => keepSgrOnly(row)).filter((row) => getVisibleText(row).trim().length > 0);
    return { stdout: `${(rows.length ? rows : ["codex"]).join("\n")}\n`, stderr: warnings.join(""), code: 0 };
  } catch (e) {
    const message = e instanceof PayloadError ? e.message : `unexpected error: ${String(e)}`;
    return { stdout: "", stderr: `${warnings.join("")}cxstatusline: ${message}\n`, code: 2 };
  }
}
