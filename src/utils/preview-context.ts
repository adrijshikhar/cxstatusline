import type { RenderContext } from "../types/RenderContext";

/** What a preview is drawn with: every widget shows its sample value. */
export const PREVIEW_CONTEXT: Omit<RenderContext, "isPreview" | "terminalWidth"> = {
  data: { payload_version: 1 },
  now: new Date(0),
  freeMemoryBytes: 0,
};
