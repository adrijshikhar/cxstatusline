import { describe, expect, it } from "bun:test";
import type { WidgetItem } from "../src/types/Widget";
import {
  DEFAULT_SPEED_WINDOW_SECONDS,
  clampSpeedWindowSeconds,
  getWidgetSpeedWindowSeconds,
  withWidgetSpeedWindowSeconds,
} from "../src/utils/speed-window";

function createWidget(metadata?: Record<string, string>): WidgetItem {
  return {
    id: "speed-widget",
    type: "total-speed",
    metadata,
  };
}

describe("speed-window helpers", () => {
  it("clamps values to the supported range", () => {
    expect(clampSpeedWindowSeconds(-1)).toBe(0);
    expect(clampSpeedWindowSeconds(90)).toBe(90);
    expect(clampSpeedWindowSeconds(5000)).toBe(3600);
  });

  it("returns default window seconds when metadata is missing or invalid", () => {
    expect(getWidgetSpeedWindowSeconds(createWidget())).toBe(DEFAULT_SPEED_WINDOW_SECONDS);
    expect(getWidgetSpeedWindowSeconds(createWidget({ windowSeconds: "abc" }))).toBe(DEFAULT_SPEED_WINDOW_SECONDS);
  });

  it("parses and clamps widget metadata window seconds", () => {
    expect(getWidgetSpeedWindowSeconds(createWidget({ windowSeconds: "45" }))).toBe(45);
    expect(getWidgetSpeedWindowSeconds(createWidget({ windowSeconds: "9999" }))).toBe(3600);
  });

  it("stores clamped window seconds in metadata while preserving existing keys", () => {
    const updated = withWidgetSpeedWindowSeconds(createWidget({ keep: "true" }), -3);
    expect(updated.metadata).toEqual({
      keep: "true",
      windowSeconds: "0",
    });
  });
});
