/**
 * Preloaded into the provider by the live tests: everything it writes is also appended to
 * `CXSTATUSLINE_TAP`, which is how a test knows the rows Codex was given to draw.
 */
const { appendFileSync } = require("node:fs");

// Custom commands inherit NODE_OPTIONS, and only the provider is of interest.
if (process.argv[2] === "provider") {
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk, ...rest) => {
    appendFileSync(process.env.CXSTATUSLINE_TAP, chunk);
    return write(chunk, ...rest);
  };
}
