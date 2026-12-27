import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openCodex } from "../../src/native/codex-client";
import { tmpEnv } from "../helpers";

const { env, root } = tmpEnv();
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A stand-in app-server: `body` sees each received `message` and `say` to answer with. */
function program(name: string, body: string): { bin: string; log: string; pid: () => number } {
  const bin = join(root, name);
  const log = join(root, `${name}.log`);
  const pidFile = join(root, `${name}.pid`);
  writeFileSync(bin, `#!${process.execPath}
const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
const say = (o) => process.stdout.write((typeof o === "string" ? o : JSON.stringify(o)) + "\\n");
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  fs.appendFileSync(${JSON.stringify(log)}, line + "\\n");
  const message = JSON.parse(line);
  ${body}
});
`);
  chmodSync(bin, 0o755);
  return { bin, log, pid: () => Number(readFileSync(pidFile, "utf8")) };
}

const hello = `if (message.method === "initialize") return say({ id: message.id, result: {} });
  if (message.id === undefined) return;`;
const alive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};

describe("openCodex", () => {
  test("says hello as an experimental client before anything else", async () => {
    const fake = program("hello", `${hello} say({ id: message.id, result: {} });`);
    const client = await openCodex(fake.bin, env);
    await client.request("config/read", { includeLayers: false });
    await client.close();

    const [first, second, third] = readFileSync(fake.log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(first.method).toBe("initialize");
    expect(first.params.clientInfo.name).toBe("cxstatusline");
    expect(first.params.capabilities).toEqual({ experimentalApi: true });
    expect(second).toEqual({ method: "initialized" });
    expect(third.method).toBe("config/read");
  });

  test("matches answers to requests by id and ignores what Codex says on its own", async () => {
    const fake = program("order", `${hello}
  if (message.method === "first") { globalThis.held = message.id; return; }
  say("not json");
  say({ method: "some/notification", params: {} });
  say({ id: globalThis.held, method: "some/request", params: {} });
  say({ id: message.id, result: "second answer" });
  say({ id: globalThis.held, result: "first answer" });`);
    const client = await openCodex(fake.bin, env);
    const answers = await Promise.all([client.request("first", {}), client.request("second", {})]);
    await client.close();
    expect(answers).toEqual(["first answer", "second answer"]);
  });

  test("rejects with Codex's own message when Codex refuses", async () => {
    const fake = program("refuse", `${hello} say({ id: message.id, error: { code: 1, message: "bad value" } });`);
    const client = await openCodex(fake.bin, env);
    await expect(client.request("config/batchWrite", {})).rejects.toThrow("config/batchWrite: bad value");
    await client.close();
  });

  test("gives up on a request that gets no answer", async () => {
    const fake = program("silent", hello);
    const client = await openCodex(fake.bin, env, 2_000);
    await expect(client.request("config/read", {})).rejects.toThrow("did not answer config/read");
    await client.close();
    expect(alive(fake.pid())).toBe(false);
  });

  test("rejects at once after close, which may be called twice", async () => {
    const fake = program("closed", `${hello} say({ id: message.id, result: {} });`);
    const client = await openCodex(fake.bin, env);
    const closing = client.close();
    await expect(client.request("config/read", {})).rejects.toThrow("codex app-server is closed");
    await Promise.all([closing, client.close()]);
    await client.close();
    expect(alive(fake.pid())).toBe(false);
  });

  test("reports a program that exits early, with what it printed", async () => {
    const fake = program("quit", `${hello} process.stderr.write("broken config\\n", () => process.exit(3));`);
    const client = await openCodex(fake.bin, env);
    await expect(client.request("config/read", {})).rejects.toThrow(/exited \(3\): broken config/);
    await expect(client.request("config/read", {})).rejects.toThrow(/exited \(3\)/);
    await client.close();
  });

  test("reports a program that cannot be started", async () => {
    await expect(openCodex(join(root, "absent"), env)).rejects.toThrow("ENOENT");
  });

  test("ends a process that never says hello", async () => {
    const fake = program("mute", "");
    await expect(openCodex(fake.bin, env, 2_000)).rejects.toThrow("did not answer initialize");
    expect(alive(fake.pid())).toBe(false);
  });

  test("ends a process that ignores both closed input and SIGTERM", async () => {
    const fake = program("stubborn", `process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);
  ${hello}`);
    const client = await openCodex(fake.bin, env);
    await client.close();
    expect(alive(fake.pid())).toBe(false);
  }, 10_000);
});
