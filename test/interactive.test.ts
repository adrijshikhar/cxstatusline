import { expect, test } from "bun:test";
import { canPrompt } from "../src/utils/interactive";

test.each([
  [false, false, false],
  [false, true, false],
  [true, false, false],
  [true, true, true],
])("prompts only when stdin=%s and stdout=%s are TTYs", (stdin, stdout, expected) => {
  expect(canPrompt({ isTTY: stdin }, { isTTY: stdout })).toBe(expected);
});
