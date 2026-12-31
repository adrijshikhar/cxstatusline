import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { windowsJob } from "./windows-job";
import { createHome } from "./home";
import { ended, stopRun } from "./processes";

test("home cleanup retries while Windows still holds an exclusive file lock", async () => {
  const home = createHome();
  let holder;
  try {
    const lock = `
      $ErrorActionPreference = 'Stop'
      $file = [IO.File]::Open((Join-Path $env:HOME 'marker'), 'CreateNew', 'Write', 'None')
      try {
        [Console]::Write('!')
        [Console]::Out.Flush()
        $null = [Console]::ReadLine()
      } finally { $file.Dispose() }
    `;
    holder = Bun.spawn(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", lock], {
      env: home.env, stdin: "pipe", stdout: "pipe", stderr: "inherit", timeout: 10_000,
    });
    const { value } = await holder.stdout.getReader().read();
    expect(new TextDecoder().decode(value)).toBe("!");
    // remove() attempts rmSync before yielding. Only then let PowerShell release the lock.
    await Promise.all([home.remove(), holder.stdin.end()]);
    expect(await holder.exited).toBe(0);
    expect(existsSync(home.root)).toBe(false);
  } finally {
    if (holder && !ended(holder)) holder.kill();
    await holder?.exited;
    await home.remove();
  }
}, 15_000);

test("the test job owns a grandchild but leaves an unrelated process alive", async () => {
  const home = createHome();
  const job = windowsJob();
  const opts = { cwd: home.project, env: home.env };
  const node = Bun.which("node")!;
  const wait = "setInterval(()=>{},1000)";
  const unrelated = Bun.spawn([node, "-e", wait], opts);
  const launch = `require("child_process").spawn(process.execPath, ["-e", "${wait}"])`;
  const codex = Bun.spawn([...job.launcher, node, "-e", launch], opts);
  try {
    const until = Date.now() + 5_000;
    while (job.pids().length < 3 && Date.now() < until) await Bun.sleep(25);
    const stopped = await stopRun({ root: home.root, job, codex, stopServer: async () => {} });
    expect(stopped.processes.length).toBeGreaterThanOrEqual(3);
    expect(stopped.leftovers).toEqual([]);
    expect(ended(codex)).toBe(true);
    expect(ended(unrelated)).toBe(false);
  } finally {
    unrelated.kill();
    await unrelated.exited;
    await home.remove();
  }
}, 20_000);

test("native provider reads UTF-8 from cmd.exe and closes its command tree on EOF", async () => {
  const home = createHome();
  const job = windowsJob();
  try {
    const config = join(home.env.XDG_CONFIG_HOME!, "cxstatusline");
    mkdirSync(config, { recursive: true });
    writeFileSync(join(config, "settings.json"), JSON.stringify({
      version: 3,
      flexMode: "full",
      lines: [[
        { id: "text", type: "custom-command", commandPath: 'node "résumé file.cjs"' },
        { id: "slow", type: "custom-command", commandPath: "node watch.cjs" },
      ]],
    }));
    writeFileSync(join(home.project, "résumé file.cjs"), 'console.log("café 東京");');
    const marker = join(home.project, "running");
    writeFileSync(join(home.project, "watch.cjs"), `
      const fs = require("node:fs");
      const child = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"]);
      fs.writeFileSync("starting", JSON.stringify([process.pid, child.pid]));
      fs.renameSync("starting", "running");
    `);
    const executable = join(import.meta.dir, "../../rust/provider/target/release/cxstatusline.exe");
    const provider = Bun.spawn([...job.launcher, executable, "provider"], {
      cwd: home.project, env: home.env, stdin: "pipe", stdout: "pipe", stderr: "inherit",
    });
    let received = "";
    const decoder = new TextDecoder();
    const output = provider.stdout.pipeTo(new WritableStream<Uint8Array>({
      write(chunk) { received += decoder.decode(chunk, { stream: true }); },
    }));
    const thread = { id: "native-windows", workspace: { cwd: home.project } };
    const params = { _meta: { "com.openai/codex-statusline-state": { thread } } };
    const deadline = Date.now() + 7_000;
    for (let id = 1; Date.now() < deadline && !ended(provider); id++) {
      provider.stdin.write(JSON.stringify({ id, method: "resources/read", params }) + "\n");
      await provider.stdin.flush();
      await Bun.sleep(50);
      if (received.includes("café 東京") && existsSync(marker)) break;
    }
    expect(received).toContain("café 東京");
    const [parent, descendant] = JSON.parse(readFileSync(marker, "utf8"));
    expect(job.pids()).toContain(parent);
    expect(job.pids()).toContain(descendant);

    // Check both descendants have exited before the outer test job cleans up.
    await provider.stdin.end();
    const until = Date.now() + 2_000;
    while (job.pids().length && Date.now() < until) await Bun.sleep(25);
    expect(job.pids()).toEqual([]);
    expect(await provider.exited).toBe(0);
    await output;
  } finally {
    try { if (job.pids().length) await job.terminate(); }
    finally { job.close(); await home.remove(); }
  }
}, 20_000);
