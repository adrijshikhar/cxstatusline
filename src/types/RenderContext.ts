import type { PayloadV1 } from "../payload";
import type { CommandResult } from "../widgets/shared/command-runner";
import type { SpeedMetrics } from "./SpeedMetrics";
import type { WidgetItem } from "./Widget";

/** Answers gathered outside the render, for a process that must not wait for any program. */
export interface BackgroundSource {
  /** undefined while the first run is still going. A repeated question gets the same answer. */
  git(args: readonly string[], cwd: string | undefined, encoding: "utf8" | "latin1"): string | null | undefined;
  changes(cwd: string | undefined): { additions: number; deletions: number } | null | undefined;
  command(item: WidgetItem, input: string, cwd: string | undefined): (CommandResult & { readonly timedOut: boolean }) | undefined;
}

/** All values available to widgets for one status-line render. */
export interface RenderContext {
  readonly data: PayloadV1;
  /** Codex's JSON as it arrived, for Custom Command's stdin. */
  readonly rawData?: Record<string, unknown>;
  readonly now: Date;
  readonly terminalWidth: number | null;
  /** Put where each flex separator is instead of padding, for a caller that lays out the row itself. */
  readonly flexMarker?: string;
  /** Explicit or pre-calculated speed metrics for token processing rates. */
  readonly speedMetrics?: SpeedMetrics | null;
  /** Explicit or pre-calculated windowed speed metrics indexed by window seconds. */
  readonly windowedSpeedMetrics?: Record<string, SpeedMetrics> | null;
  /** Deprecated input retained for callers that still construct test contexts. */
  readonly freeMemoryBytes?: number;
  /** Memory is sampled by the command once per render, never by a widget. */
  readonly memoryUsage?: { used: number; total: number };
  /** Presentation-compatible views derived solely from the Codex payload. */
  readonly usageData?: {
    fiveHourUsage?: number | undefined;
    fiveHourResetAt?: string | undefined;
    weeklyUsage?: number | undefined;
    weeklyResetAt?: string | undefined;
    error?: string | undefined;
  };
  readonly isPreview: boolean;
  readonly minimalist?: boolean;
  readonly contextPercentage?: number;
  readonly lineIndex?: number;
  readonly globalSeparatorIndex?: number;
  readonly globalPowerlineThemeIndex?: number;
  readonly globalPowerlineStartCapIndex?: number;
  /** Absence disables command caching, falling back to synchronous execution (used by TUI and tests). */
  readonly commandCacheDir?: string;
  readonly liveGit?: boolean;
  readonly gitCacheTtlSeconds?: number;
  /** When set, a render must not start any program. */
  readonly background?: BackgroundSource;
}

