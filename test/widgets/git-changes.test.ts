import { expect, it } from "bun:test";
import { DEFAULT_SETTINGS } from "../../src/types/Settings";
import type { RenderContext } from "../../src/types/RenderContext";
import { GitChangesWidget } from "../../src/widgets/GitChanges";

const data = { payload_version: 1 as const, git: { changes: { additions: 42, deletions: 10 } }, session: { cwd: "/nonexistent/path/for/test" } };

it.each([
  [undefined, "(+42,-10)"],
  [{ symbolInsertions: "▲", symbolDeletions: "▼" }, "(▲42,▼10)"],
  [{ symbolInsertions: "", symbolDeletions: "" }, "(42,10)"],
])("with the symbols %j shows %s, live and in preview", (metadata, expected) => {
  for (const isPreview of [false, true]) {
    const context: RenderContext = { data, now: new Date(0), terminalWidth: 80, isPreview };
    expect(new GitChangesWidget().render({ id: "1", type: "git-changes", metadata }, context, DEFAULT_SETTINGS)).toBe(expected);
  }
});
