import { expect } from "bun:test";
import { PassThrough } from "node:stream";
import { render } from "ink";
import { act, type ReactNode } from "react";

export interface TuiHarness {
  lastFrame(): string;
  /** Waits until the frame contains `text`; after 3 seconds it fails with the last frame. */
  shows(text: string): Promise<void>;
  /** Types `input` and gives the screen time to follow. */
  write(input: string): Promise<void>;
  cleanup(): void;
}

/**
 * Draws `node` on a terminal of its own. With `flush` React's effects run before a keypress returns:
 * a pause alone loses selections on CI.
 */
export function createTui(node: ReactNode, { columns = 120, flush = false } = {}): TuiHarness {
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode: () => stdin,
    ref: () => stdin,
    unref: () => stdin,
  }) as PassThrough;
  const stdout = Object.assign(new PassThrough(), { columns, rows: 40 });
  let lastFrame = "";
  stdout.on("data", (chunk: Buffer) => { lastFrame = chunk.toString(); });
  const instance = render(node, {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    stderr: new PassThrough() as unknown as NodeJS.WriteStream,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  });
  return {
    lastFrame: () => lastFrame,
    async shows(text) {
      for (const end = Date.now() + 3_000; !lastFrame.includes(text) && Date.now() < end;) await Bun.sleep(5);
      expect(lastFrame).toContain(text);
    },
    async write(input) {
      const type = async (): Promise<void> => {
        stdin.write(input);
        await new Promise<void>((resolve) => setTimeout(resolve, 50));
      };
      if (!flush) return type();
      const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
      const previous = environment.IS_REACT_ACT_ENVIRONMENT;
      environment.IS_REACT_ACT_ENVIRONMENT = true;
      try {
        await act(type);
      } finally {
        environment.IS_REACT_ACT_ENVIRONMENT = previous;
      }
    },
    cleanup() {
      instance.unmount();
      instance.cleanup();
    },
  };
}
