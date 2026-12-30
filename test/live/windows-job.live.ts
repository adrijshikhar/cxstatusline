import { expect, test } from "bun:test";
import { windowsJob } from "./windows-job";
import { createHome } from "./home";
import { ended, stopRun } from "./processes";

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
