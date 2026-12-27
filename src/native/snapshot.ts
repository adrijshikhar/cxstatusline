/**
 * The thread snapshot Codex sends with each footer read, turned into the payload the renderer
 * already knows. The snapshot comes from outside, so every field is unknown until checked: a
 * missing or wrong-typed one is left out, never replaced with a zero.
 */
import type { PayloadV1, RateWindow } from "../payload";

/** What Codex does not send and the provider finds out on this machine. */
export interface LocalFacts {
  readonly branch?: string;
  readonly changes?: { readonly additions: number; readonly deletions: number };
  readonly pr?: number;
  readonly projectRoot?: string;
  readonly hostname?: string;
  readonly startedAt?: string;
}

export interface SnapshotThread {
  readonly id: string;
  readonly cwd: string | undefined;
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;
const obj = (v: unknown): Obj => (isObj(v) ? v : {});
const ratio = (percent: number | undefined): number | undefined =>
  percent === undefined ? undefined : percent / 100;

/** `o` without its `undefined` values, or nothing at all when that leaves it empty. */
function present<T extends object>(o: T): T | undefined {
  const entries = Object.entries(o).filter(([, v]) => v !== undefined);
  return entries.length === 0 ? undefined : (Object.fromEntries(entries) as T);
}

const within = (minutes: number | undefined, from: number, to: number): boolean =>
  minutes !== undefined && minutes >= from && minutes <= to;
// Codex's own tolerances: a window is named by its length, give or take 5%.
const isFiveHour = (w: Obj | undefined): boolean => within(num(w?.window_minutes), 285, 315);
const isWeekly = (w: Obj | undefined): boolean => within(num(w?.window_minutes), 9576, 10584);

/** Which of the two limits Codex would call 5-hour and weekly. The order of the rules matters. */
function limitWindows(rateLimits: unknown): { fiveHour: Obj | undefined; weekly: Obj | undefined } {
  const entries: unknown[] = Array.isArray(rateLimits) ? rateLimits : [];
  const codex = obj(entries.find((entry) => obj(entry).limit_id === "codex"));
  const primary = isObj(codex.primary_limit) ? codex.primary_limit : undefined;
  const secondary = isObj(codex.secondary_limit) ? codex.secondary_limit : undefined;

  let fiveHour: Obj | undefined;
  if (isFiveHour(primary)) fiveHour = primary;
  else if (isFiveHour(secondary) && (isWeekly(primary) || isWeekly(secondary))) fiveHour = secondary;
  else if (primary !== undefined && !isWeekly(primary)) fiveHour = primary;
  else if (isWeekly(primary) && !isWeekly(secondary)) fiveHour = secondary;

  return { fiveHour, weekly: [primary, secondary].find(isWeekly) ?? secondary };
}

/** Unix seconds as ISO-8601. A number no `Date` can hold would make `toISOString` throw. */
function isoTime(seconds: unknown): string | undefined {
  const date = new Date((num(seconds) ?? Number.NaN) * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function rateWindow(limit: Obj | undefined): RateWindow | undefined {
  return present({ used: ratio(num(limit?.used_percent)), resets_at: isoTime(limit?.resets_at) });
}

/** All three parts or nothing: a partial sum would read as a real, smaller count. */
function usedTokens(total: Obj): number | undefined {
  const other = num(total.other_input_tokens);
  const cacheWrite = num(total.cache_write_input_tokens);
  const output = num(total.output_tokens);
  if (other === undefined || cacheWrite === undefined || output === undefined) return undefined;
  return other + cacheWrite + output;
}

function usage(thread: Obj, account: Obj): PayloadV1["usage"] {
  const context = obj(obj(thread.usage).context);
  const total = obj(obj(thread.usage).total);
  const percent = num(context.used_percentage);
  const limits = limitWindows(account.rate_limits);
  return present({
    context_used: ratio(percent),
    // Subtracted before dividing, so that 3% leaves exactly 0.97.
    context_remaining: ratio(percent === undefined ? undefined : 100 - percent),
    context_tokens: num(context.used_tokens),
    context_window: num(context.context_window_size),
    used_tokens: usedTokens(total),
    input_tokens: num(total.total_input_tokens),
    output_tokens: num(total.output_tokens),
    cached_input_tokens: num(total.cache_read_input_tokens),
    five_hour: rateWindow(limits.fiveHour),
    weekly: rateWindow(limits.weekly),
  });
}

/** Codex's permission profile, under the sandbox-policy names the payload has always carried. */
function permissions(value: unknown): string | undefined {
  const profile = obj(value);
  if (profile.type === "disabled") return "danger-full-access";
  if (profile.type === "external") return "external-sandbox";
  if (profile.type !== "managed") return undefined;
  const fileSystem = obj(profile.file_system).type;
  if (fileSystem === "unrestricted") {
    return profile.network === "enabled" ? "danger-full-access" : "external-sandbox";
  }
  if (fileSystem !== "restricted") return undefined;
  if (profile.profile_id === ":read-only") return "read-only";
  return profile.profile_id === ":workspace" ? "workspace-write" : undefined;
}

/** The id of a snapshot that names no thread. It may stand for any conversation. */
export const UNKNOWN_THREAD_ID = "unknown";

export function snapshotThread(snapshot: unknown): SnapshotThread {
  const thread = obj(obj(snapshot).thread);
  return { id: str(thread.id) ?? UNKNOWN_THREAD_ID, cwd: str(obj(thread.workspace).cwd) };
}

export function toPayload(snapshot: unknown, facts: LocalFacts): PayloadV1 {
  const root = obj(snapshot);
  const thread = obj(root.thread);
  const model = obj(thread.model);
  const parts = {
    model: present({ name: str(model.display_name) ?? str(model.id), reasoning: str(model.reasoning_level) }),
    git: present({ branch: facts.branch, changes: facts.changes, pr: facts.pr }),
    usage: usage(thread, obj(root.account)),
    session: present({
      id: str(thread.id),
      cwd: str(obj(thread.workspace).cwd),
      project_root: facts.projectRoot,
      hostname: facts.hostname,
      approval_mode: str(obj(thread.approval).policy),
      permissions: permissions(thread.permissions),
      run_state: str(obj(thread.agent).state),
      codex_version: str(obj(root.app).cli_version),
      thread_title: str(thread.name),
      started_at: facts.startedAt,
    }),
  };
  return { payload_version: 1, ...present(parts) };
}
