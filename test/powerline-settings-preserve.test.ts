import { describe, expect, it } from "bun:test";
import { buildEnabledPowerlineSettings } from "../src/utils/powerline-settings";
import { DEFAULT_SETTINGS } from "../src/types/Settings";

describe("buildEnabledPowerlineSettings", () => {
  it("keeps manual separators in config when enabling Powerline", () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      lines: [[
        { id: "1", type: "model" as const },
        { id: "2", type: "separator" as const },
        { id: "3", type: "context-length" as const },
      ]],
    };
    const updated = buildEnabledPowerlineSettings(settings);
    expect(updated.lines[0]?.map((i) => i.type)).toEqual(["model", "separator", "context-length"]);
  });

  it("keeps a custom theme when enabling powerline again", () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      powerline: {
        ...DEFAULT_SETTINGS.powerline,
        enabled: false,
        theme: "custom",
      },
    };

    const updated = buildEnabledPowerlineSettings(settings);
    expect(updated.powerline.theme).toBe("custom");
  });
});
