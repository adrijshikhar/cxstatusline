// Preloaded into cxstatusline 0.26.0: each asset of its releases is downloaded from GitHub once, then
// served from RELEASE_CACHE.
const { createReadStream, existsSync, renameSync, statSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { Readable } = require("node:stream");

const real = globalThis.fetch;
const RELEASES = "https://github.com/adrijshikhar/cxstatusline/releases/download/";

globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (!url.startsWith(RELEASES)) return real(input, init);
  const file = join(process.env.RELEASE_CACHE, url.slice(RELEASES.length).replaceAll("/", "_"));
  if (!existsSync(file)) {
    const response = await real(url);
    if (!response.ok) return response;
    writeFileSync(`${file}.part`, Buffer.from(await response.arrayBuffer()));
    renameSync(`${file}.part`, file);
  }
  return new Response(Readable.toWeb(createReadStream(file)), { headers: { "content-length": String(statSync(file).size) } });
};
