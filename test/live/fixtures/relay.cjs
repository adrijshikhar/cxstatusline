// Observe completed footer reads without changing the bytes Codex or the provider receives.
const { spawn } = require("node:child_process");
const { renameSync, writeFileSync } = require("node:fs");
const { StringDecoder } = require("node:string_decoder");

const [file, program, ...args] = process.argv.slice(2);
const child = spawn(program, args, { stdio: ["pipe", "pipe", "inherit"] });

function observe(stream, accept) {
  const decoder = new StringDecoder("utf8");
  let rest = "";
  stream.on("data", chunk => {
    const lines = (rest + decoder.write(chunk)).split("\n");
    rest = lines.pop();
    for (const line of lines) {
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      if (message?.jsonrpc === "2.0") accept(message);
    }
  });
}

const footer = "ui://cxstatusline/footer";
const pending = new Set();
observe(process.stdin, ({ id, method, params }) => {
  if (id !== undefined && method === "resources/read" && params?.uri === footer) pending.add(id);
});
observe(child.stdout, ({ id, result }) => {
  if (!pending.delete(id)) return;
  const content = result?.contents?.find(item => item.uri === footer);
  if (typeof content?.text !== "string") return;
  // Atomic replacement: the screen reader never sees a partial write or a request snapshot.
  writeFileSync(file + ".new", content.text);
  renameSync(file + ".new", file);
});

process.stdin.pipe(child.stdin);
child.stdout.pipe(process.stdout);
child.stdin.on("error", () => process.stdin.destroy());
child.on("error", () => { process.exitCode = 1; });
child.on("close", (code, signal) => {
  process.stdin.destroy();
  if (signal) process.kill(process.pid, signal);
  else process.exitCode = code ?? 1;
});
