import { createInterface, type ReadLineOptions } from "node:readline";

/** A yes or no question. Only a typed yes counts: Ctrl-C and the end of input are a no. */
export function confirmOnTerminal(
  question: string,
  io: ReadLineOptions = { input: process.stdin, output: process.stdout },
): Promise<boolean> {
  const lines = createInterface(io);
  return new Promise((resolve) => {
    lines.on("close", () => resolve(false));
    lines.on("SIGINT", () => lines.close());
    lines.question(`${question} [y/N] `, (answer) => {
      resolve(/^y(es)?$/i.test(answer.trim()));
      lines.close();
    });
  });
}

export function canPrompt(
  stdin: Pick<NodeJS.ReadStream, "isTTY">,
  stdout: Pick<NodeJS.WriteStream, "isTTY">,
): boolean {
  return Boolean(stdin.isTTY && stdout.isTTY);
}
