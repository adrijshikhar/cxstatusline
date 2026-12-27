// Stands in for `cxstatusline provider` in install tests: the real server with a fixed footer.
// CXSTATUSLINE_FAKE_PROVIDER picks a way to fail; CXSTATUSLINE_FAKE_LOG records how it was started.
import { writeFileSync } from "node:fs";
import { PassThrough } from "node:stream";
import { serve } from "../../src/native/server";

const mode = process.env.CXSTATUSLINE_FAKE_PROVIDER;
const log = process.env.CXSTATUSLINE_FAKE_LOG;
if (log) writeFileSync(log, JSON.stringify({ pid: process.pid, argv: process.argv.slice(2), env: process.env }));

if (mode === "exits") {
  console.error("Cannot find module 'ink'");
  process.exit(1);
} else if (mode === "silent") {
  setInterval(() => {}, 1_000);
} else {
  const input = new PassThrough();
  // A method the server does not know gets an error answer, as a broken one would.
  const renamed: Record<string, string> = { "no-tools": "tools/list", "no-footer": "resources/read" };
  process.stdin.on("data", (chunk) => input.write(mode && renamed[mode] ? String(chunk).replaceAll(renamed[mode]!, "gone") : chunk));
  process.stdin.on("end", () => input.end());
  await serve({
    input,
    output: process.stdout,
    version: "test",
    render: () => {
      if (mode === "failed-footer") throw new Error("boom");
      return "footer";
    },
  });
  // Only a provider that was let leave gets here.
  if (log) writeFileSync(`${log}.closed`, "");
}
