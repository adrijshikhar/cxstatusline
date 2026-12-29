import type { RunResult } from "../../src/env";

export function fakeProbe(args: readonly string[], load: () => object): RunResult | undefined;

export function fakeRequests(
  userFile: string,
  save: (state: object) => void,
  interrupt: () => void,
): Record<string, (state: object, params: object) => unknown>;
