/** Run explicitly after cargo build --release. The regular Node suite needs no Rust toolchain. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { version } from "../../package.json";
import { buildBundles } from "../../scripts/bundles";
import { resolvePaths } from "../../src/paths";
import { CURRENT_VERSION } from "../../src/types/Settings";
import { tmpEnv } from "../helpers";
import { providerPipes } from "./provider-pipes";

const windows = process.platform === "win32";
const rust = join(import.meta.dir, "../../rust/provider/target/release", windows ? "cxstatusline-provider.exe" : "cxstatusline-provider");
const fixture = JSON.parse(readFileSync(join(import.meta.dir, "../fixtures/codex-snapshot-0.180.0.json"), "utf8"));
const settings = JSON.stringify({ version: CURRENT_VERSION, lines: [[{ id: "0", type: "model" }]], flexMode: "full" });

function read(display_name: string | undefined) {
  const thread = { ...fixture.thread, model: { ...fixture.thread.model, display_name } };
  return {
    method: "resources/read",
    params: { uri: "ui://cxstatusline/footer", _meta: { "com.openai/codex-statusline-state": { ...fixture, thread } } },
  };
}

const requests = [
  { method: "initialize" },
  { method: "tools/list" },
  read(fixture.thread.model.display_name),
  read("Updated model"),
  read(undefined),
  { method: "ping" },
].map((request, id) => ({ id, line: JSON.stringify({ jsonrpc: "2.0", id, ...request }) + "\n" }));

function memoryMiB(pid: number) {
  const bytes = windows
    ? Number(execFileSync("powershell.exe", ["-NoProfile", "-Command", `(Get-Process -Id ${pid}).WorkingSet64`]))
    : Number(execFileSync("/bin/ps", ["-o", "rss=", "-p", String(pid)])) * 1024;
  assert(bytes > 0, "provider memory unavailable");
  return bytes / (1024 * 1024);
}

async function run(name: string, executable: string, args: string[]) {
  const { env, root } = tmpEnv();
  try {
    mkdirSync(env.PATH!); // Both executables start by absolute path, with no Node on PATH.
    const paths = resolvePaths(env);
    mkdirSync(paths.configDir, { recursive: true });
    writeFileSync(paths.settingsFile, settings);
    const start = performance.now();
    const server = providerPipes(executable, args, env);
    try {
      const replies = [];
      for (const { id, line } of requests) {
        const answer = await server.send(id, line);
        if (id >= 2 && id <= 4) {
          const [content] = answer.result.contents;
          content.text = JSON.parse(content.text);
          if (id === 2) {
            const ms = performance.now() - start;
            console.log(`${name} model only: ${ms.toFixed(1)} ms to first tree, ${memoryMiB(server.child.pid!).toFixed(1)} MiB`);
          }
        }
        replies.push(answer);
      }
      await server.finish();
      assert.equal(server.out.stderr, "");
      return replies;
    } finally {
      if (server.child.exitCode === null) server.child.kill("SIGKILL");
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const { root } = tmpEnv("provider-build-");
try {
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  await buildBundles(root, { CXSTATUSLINE_VERSION: JSON.stringify(version) });
  const node = await run("Node", Bun.which("node")!, [join(root, "cxstatusline.js"), "provider"]);
  const candidate = await run("Rust", rust, []);
  assert.deepEqual(candidate, node);
  const label = (index: number) => node[index].result.contents[0].text.children[0].children[0].children[0].children;
  assert.deepEqual(label(2), ["Model: GPT-5.6 Terra"]);
  assert.deepEqual(label(3), ["Model: Updated model"]);
  assert.deepEqual(label(4), ["Model: gpt-5.6-terra"]);
  // A wrong label in an otherwise identical reference tree must fail comparison.
  label(2)[0] = "Model: wrong";
  assert.throws(() => assert.deepEqual(candidate, node), assert.AssertionError);
} finally {
  rmSync(root, { recursive: true, force: true });
}
