#!/usr/bin/env node
// Stands in for Codex in tests: `--version` and the app-server requests we make, answered from the
// JSON file named by FAKE_CODEX_STATE. Every write is applied there and recorded in `writes`.
//
// State: { version, config, managed?, features?, pageSize?, stuckCursor?, status?, writes? }
//   config:  the user's own config.toml
//   managed: `[tui]` keys that win over the user's, as a managed setting does
//   stuckCursor: the feature list never gets past its first page
//   status:  replaces what mcpServerStatus/list would answer
//   daemon:  `app-server daemon version` finds a background server; true for a managed one, else what it prints
//   unloadable: a write leaves a config.toml that no config/read can parse
//   interrupt: a write sends SIGINT to whoever asked for it, as Ctrl-C would
//   update:  what `codex update` does: `fail` exits 1, `version` is installed, `link: [from, to]`
//            replaces `from` with a link to `to`, as Codex's standalone updater does with its own
//
// A write also puts the user's configuration in $CODEX_HOME/config.toml, as JSON. While that file
// is there it is what counts (lines starting with # are comments), so a test can change the bytes.
import { readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fakeRequests } from "./fake-requests.mjs";

const file = process.env.FAKE_CODEX_STATE;
const userFile = join(process.env.CODEX_HOME ?? join(process.env.HOME, ".codex"), "config.toml");
const save = (state) => writeFileSync(file, JSON.stringify(state));
const load = () => JSON.parse(readFileSync(file, "utf8"));

const handlers = fakeRequests(userFile, save, () => process.kill(process.ppid, "SIGINT"));

if (process.argv[2] === "--version") {
  console.log(`codex-cli ${load().version ?? "0.180.0"}`);
} else if (process.argv[2] === "update") {
  const state = load();
  const { fail, version, link } = state.update ?? {};
  if (fail) process.exit(1);
  if (link) {
    rmSync(link[0], { force: true });
    symlinkSync(link[1], link[0]);
  }
  save({ ...state, version: version ?? state.version });
} else if (process.argv[3] === "daemon") {
  const { daemon } = load();
  if (daemon) console.log(JSON.stringify(daemon === true ? { status: "running", backend: "pid" } : daemon));
  process.exitCode = daemon ? 0 : 1;
} else {
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) continue;
    const handler = handlers[method];
    let answer = { id, error: { code: -32601, message: `no method ${method}` } };
    try {
      if (handler) answer = { id, result: handler(load(), params) };
    } catch (error) {
      answer = { id, error: { code: -32603, message: `failed to read configuration: ${error.message}` } };
    }
    process.stdout.write(`${JSON.stringify(answer)}\n`);
  }
}
