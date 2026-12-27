import { expect, it } from "bun:test";
import { DEFAULT_SETTINGS } from "../../src/types/Settings";
import type { RenderContext } from "../../src/types/RenderContext";
import { GitChangesWidget } from "../../src/widgets/GitChanges";

const data = { payload_version: 1 as const, git: { changes: { additions: 12, deletions: 3 } }, session: { cwd: "/nonexistent/path/for/test" } };

it.each([
  [undefined, "(+12,-3)", "(+42,-10)"],
  [{ symbolInsertions: "▲", symbolDeletions: "▼" }, "(▲12,▼3)", "(▲42,▼10)"],
  [{ symbolInsertions: "", symbolDeletions: "" }, "(12,3)", "(42,10)"],
])("with the symbols %j shows %s, and %s in preview", (metadata, live, preview) => {
  for (const [isPreview, expected] of [[false, live], [true, preview]] as const) {
    const context: RenderContext = { data, now: new Date(0), terminalWidth: 80, isPreview };
    expect(new GitChangesWidget().render({ id: "1", type: "git-changes", metadata }, context, DEFAULT_SETTINGS)).toBe(expected);
  }
});
