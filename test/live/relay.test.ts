import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpEnv } from "../helpers";

const node = Bun.which("node")!;
const relay = join(import.meta.dir, "fixtures", "relay.cjs");
const tap = join(import.meta.dir, "fixtures", "tap.cjs");
const uri = "ui://cxstatusline/footer";

test("relay forwards bytes, EOF, stderr and failure, and agrees with the Node tap on a split tree", () => {
  const { env, root } = tmpEnv("relay with spaces ");
  const file = join(root, "tree.json");
  const log = join(root, "tap.jsonl");
  const child = join(root, "fake.cjs");
  const input = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "resources/read", params: { uri } }) + "\r\n";
  const tree = JSON.stringify({ type: "text", children: ["split 🚀"] });
  const reply = (id: number | string, text: string) =>
    JSON.stringify({ jsonrpc: "2.0", id, result: { contents: [{ uri, text }] } }) + "\r\n";
  const output = reply(2, tree) + reply("2", '"different id"') + reply(2, '"already answered"');

  // Only respond after EOF. Split the write within a UTF-8 character.
  writeFileSync(child, `
    const chunks = [];
    process.stdin.on("data", chunk => chunks.push(chunk));
    process.stdin.on("end", () => {
      if (!Buffer.concat(chunks).equals(Buffer.from(${JSON.stringify(input)}))) process.exit(9);
      const bytes = Buffer.from(${JSON.stringify(output)});
      const split = bytes.indexOf("🚀") + 1;
      process.stdout.write(bytes.subarray(0, split));
      setTimeout(() => {
        process.stdout.write(bytes.subarray(split));
        process.stderr.write("child failed");
        process.exitCode = 7;
      }, 20);
    });
  `);
  const result = spawnSync(node, [relay, file, node, "--require", tap, child, "provider"], {
    input, encoding: "utf8", env: { ...env, CXSTATUSLINE_TAP: log }, timeout: 4_000,
  });
  expect(result.status).toBe(7);
  expect(result.stderr).toBe("child failed");
  expect(result.stdout).toBe(output);
  const tapped = readFileSync(log, "utf8");
  expect(tapped).toBe(output);
  expect(readFileSync(file, "utf8")).toBe(JSON.parse(tapped.split("\n")[0]!).result.contents[0].text);
});
