/**
 * One Codex snapshot in, one footer tree out. Codex asks about once a second, in a process that
 * serves several conversations for hours, so a read never waits and never fails.
 */
import { createHash } from "node:crypto";
import { usageDataOf } from "../commands/render";
import type { Paths } from "../paths";
import type { Settings } from "../types/Settings";
import { renderStatusLines } from "../utils/renderer";
import { type FactReader, needsOf } from "./facts";
import { FAILED_FOOTER } from "./names";
import { snapshotThread, type SnapshotThread, toPayload, UNKNOWN_THREAD_ID } from "./snapshot";
import { FLEX_MARKER, toTree, type UiNode } from "./tree";

export interface FooterDeps {
  readonly settings: () => Settings;
  readonly facts: Pick<FactReader, "read">;
  readonly paths: Paths;
  readonly now: () => Date;
  /** Told of each distinct failure once: the footer itself only goes on showing what it had. */
  readonly onError?: (error: unknown) => void;
}

const MAX_THREADS = 50;
// A message can carry something new each second; past this many, new ones go unreported.
const MAX_MESSAGES = 50;
const FAILED = toTree([FAILED_FOOTER]);

export class Footer {
  private readonly deps: FooterDeps;
  // The last good tree of each thread, least recently drawn first
  private readonly trees = new Map<string, UiNode>();
  private readonly reported = new Set<string>();

  constructor(deps: FooterDeps) {
    this.deps = deps;
  }

  render(snapshot: unknown): UiNode {
    let threadId: string | undefined;
    try {
      const thread = snapshotThread(snapshot);
      // Without an id there is no telling whose tree would come back.
      threadId = thread.id === UNKNOWN_THREAD_ID ? undefined : thread.id;
      const tree = this.draw(snapshot, thread);
      if (threadId !== undefined) this.remember(threadId, tree);
      return tree;
    } catch (error) {
      this.report(error);
      return (threadId === undefined ? undefined : this.trees.get(threadId)) ?? FAILED;
    }
  }

  private draw(snapshot: unknown, thread: SnapshotThread): UiNode {
    const settings = this.deps.settings();
    const revision = createHash("sha1").update(JSON.stringify(snapshot) ?? "").digest("hex");
    const facts = this.deps.facts.read({ snapshot, thread, needs: needsOf(settings), revision });
    const payload = toPayload(snapshot, facts.local);
    const rows = renderStatusLines(settings, {
      data: payload,
      rawData: { ...payload },
      now: this.deps.now(),
      terminalWidth: facts.width,
      memoryUsage: facts.memory,
      usageData: usageDataOf(payload),
      isPreview: false,
      commandCacheDir: this.deps.paths.commandCacheDir,
      background: facts.source,
      flexMarker: FLEX_MARKER,
    });
    // toTree drops every escape but the colours, and keeps the flex markers.
    return toTree(rows);
  }

  private report(error: unknown): void {
    try {
      const message = error instanceof Error ? error.message : String(error);
      if (this.reported.has(message) || this.reported.size >= MAX_MESSAGES) return;
      this.reported.add(message);
      this.deps.onError?.(error);
    } catch {
      // A report that fails must not cost the footer.
    }
  }

  private remember(threadId: string, tree: UiNode): void {
    this.trees.delete(threadId);
    this.trees.set(threadId, tree);
    if (this.trees.size > MAX_THREADS) {
      this.trees.delete(this.trees.keys().next().value!);
    }
  }
}
