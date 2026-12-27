import { expect, it } from "bun:test";
import { DEFAULT_SETTINGS } from "../../src/types/Settings";
import type { RenderContext } from "../../src/types/RenderContext";
import { FreeMemoryWidget } from "../../src/widgets/FreeMemory";

const [K, M, G] = [1024, 1024 ** 2, 1024 ** 3];
const show = (context: object, rawValue = true) =>
  new FreeMemoryWidget().render({ id: "mem", type: "free-memory", rawValue }, { data: {}, isPreview: false, ...context } as RenderContext, DEFAULT_SETTINGS);

// 1023.6M is 1.0G, not 1024M
it.each([
  [1023.6, "1K"], [1023.4, "1023B"], [1023.6 * K, "1M"], [1023.4 * K, "1023K"], [1023.6 * M, "1.0G"], [1023.4 * M, "1023M"], [Number.NaN, "0B"],
])("shows %d bytes as %s", (used, expected) => {
  expect(show({ memoryUsage: { total: 2 * G, used } })).toBe(`${expected}/2.0G`);
});

it("takes the memory from where it is known", () => {
  expect(show({ memoryUsage: { total: 2 * G, used: G } }, false)).toBe("Mem: 1.0G/2.0G");
  expect(show({ data: { memory: { totalBytes: 2 * G, freeBytes: G } } })).toBe("1.0G/2.0G");
  expect(show({ freeMemoryBytes: G })).toBe("1.0G");
  expect(show({ data: { memory: { totalBytes: Number.NaN, freeBytes: Number.NaN } } })).toBeNull();
});
