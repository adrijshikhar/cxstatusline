// `install` as a process of its own, for a test to kill: right after Codex's write it leaves a
// config.toml Codex cannot load, as its writer can, and waits. Argument: the stock codex.
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { runInstall } from "../../../src/commands/install";
import { openCodex } from "../../../src/native/codex-client";
import { resolvePaths } from "../../../src/paths";

const codex = process.argv[2]!;
const paths = resolvePaths(process.env);
// Exits by hand: the request that never answers would keep the process waiting.
process.exit(await runInstall({ yes: true }, {
  env: process.env,
  paths,
  run: (cmd, args) => {
    const r = spawnSync(cmd, [...args], { encoding: "utf8" });
    return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
  },
  script: resolve(import.meta.dir, "../../../src/cli.ts"),
  node: process.execPath,
  isTTY: false,
  say: () => {},
  ask: async () => false,
  openCodex: async (bin, env, timeout) => {
    const client = await openCodex(bin, env, timeout);
    return {
      close: client.close,
      request: async (method, params) => {
        if (method !== "experimentalFeature/list") return client.request(method, params);
        writeFileSync(join(paths.codexHome, "config.toml"), "[tui.# broken\n");
        console.log("written");
        return new Promise((done) => setTimeout(done, 60_000));
      },
    };
  },
}));
