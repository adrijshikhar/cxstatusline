/** Exercise the production CLI with a private, stock Codex and no user PATH. */
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { version } from "../../package.json";
import { providerPipes } from "../native/provider-pipes";
import { createHome } from "./home";
import { stockCodex } from "./stock";

delete process.env.CODEX_BIN;
const stock = await stockCodex(process.env.CODEX_VERSION ?? "latest");
const windows = process.platform === "win32";
const name = windows ? "cxstatusline.exe" : "cxstatusline";
const cli = join(import.meta.dir, "../../rust/provider/target/release", name);

// Windows locks an executable while it is mapped. Exercise the same open
// provider on every OS so replacement is also detected where renames succeed.
async function repeatWhileRunning(staged: string, env: Record<string, string>, cwd: string, repeat: () => void) {
  const provider = providerPipes(staged, ["provider"], env, cwd);
  try {
    const params = {
      uri: "ui://cxstatusline/footer",
      _meta: { "com.openai/codex-statusline-state": { thread: { id: "repeat", workspace: { cwd } } } },
    };
    for (const id of [1, 2]) {
      const answer = await provider.send(id, JSON.stringify({ jsonrpc: "2.0", id, method: "resources/read", params }) + "\n");
      expect(answer.result.contents[0].text).toContain("PROFILE_LAYOUT");
      if (id === 1) repeat();
    }
    await provider.finish();
  } finally {
    if (provider.child.exitCode === null) provider.child.kill("SIGKILL");
    await provider.exited;
  }
}

for (const existing of [false, true]) {
  test(`native install, doctor, repeat and revert with ${existing ? "an existing selection" : "a fresh home"}`, async () => {
    const home = createHome();
    try {
      const env = { ...home.env };
      if (windows) {
        if (existing) {
          // npm on Windows normally exposes a .cmd file, not codex.exe.
          env.PATH = join(home.root, "tools");
          mkdirSync(env.PATH);
          env.STOCK_CLI = stock;
          writeFileSync(join(env.PATH, "codex.cmd"), '@echo off\r\n"%STOCK_CLI%" %*\r\n');
        } else {
          env.PATH = dirname(stock);
        }
        delete env.HOME;
        delete env.XDG_DATA_HOME;
      } else {
        // The stock npm launcher needs Node. Only those two programs are visible.
        env.PATH = join(home.root, "tools");
        mkdirSync(env.PATH);
        symlinkSync(stock, join(env.PATH, "codex"));
        symlinkSync(Bun.which("node")!, join(env.PATH, "node"));
      }
      const staged = join((env.XDG_DATA_HOME ?? env.LOCALAPPDATA)!, "cxstatusline/bin", version, name);
      const file = join(home.codexHome, "config.toml");
      const read = () => readFileSync(file, "utf8");
      const parsed = () => Bun.TOML.parse(read()) as {
        tui?: { status_line_provider?: unknown };
        mcp_servers?: { cxstatusline?: { command: string; args: string[] } };
      };
      const run = (args: string[], status = 0) => {
        const result = Bun.spawnSync([cli, ...args], { env, cwd: home.project, stdin: "ignore", timeout: 30_000 });
        expect(result.exitCode, result.stderr.toString()).toBe(status);
      };
      const settings = join(home.root, ".config", "cxstatusline", "settings.json");
      const state = join(home.root, ".local", "state", "cxstatusline");
      if (existing) {
        // With HOME absent on Windows, defaults must resolve under USERPROFILE.
        delete env.XDG_CONFIG_HOME;
        delete env.XDG_CACHE_HOME;
        delete env.XDG_STATE_HOME;
        mkdirSync(dirname(settings), { recursive: true });
        writeFileSync(settings, JSON.stringify({
          version: 3, lines: [[{ id: "0", type: "custom-text", customText: "PROFILE_LAYOUT" }]],
        }));
        const original = '# retained\n[tui]\nstatus_line_provider = { server = "other", tool = "footer" }\n';
        writeFileSync(file, original);
        run(["install"], 1);
        expect(read()).toBe(original);
        expect(existsSync(staged)).toBe(false);
      }
      run(existing ? ["install", "-y"] : ["install"]);
      expect(parsed().mcp_servers?.cxstatusline).toMatchObject({ command: staged, args: ["provider"] });
      expect(parsed().tui?.status_line_provider).toEqual({ server: "cxstatusline", tool: "statusline" });
      const before = read();
      const installed = statSync(staged);
      const records = readdirSync(state).filter(name => /^native-[0-9a-f]{12}\.json$/.test(name));
      expect(records).toHaveLength(1);
      const record = join(state, records[0]!);
      if (existing) {
        const saved = JSON.parse(readFileSync(record, "utf8"));
        expect(saved.previous).toEqual({ server: "other", tool: "footer" });
        const backups = join(state, "backup");
        expect(readdirSync(backups).some(dir => {
          const copy = join(backups, dir, "settings.json");
          return existsSync(copy) && readFileSync(copy, "utf8") === readFileSync(settings, "utf8");
        })).toBe(true);
      }
      run(["doctor"]);
      if (existing) await repeatWhileRunning(staged, env, home.project, () => run(["install"]));
      else run(["install"]);
      expect(read()).toBe(before);
      expect(statSync(staged).mtimeMs).toBe(installed.mtimeMs);
      expect(statSync(staged).ino).toBe(installed.ino);
      run(["revert"]);
      expect(existsSync(record)).toBe(false);
      expect(parsed().mcp_servers?.cxstatusline).toBeUndefined();
      expect(parsed().tui?.status_line_provider).toEqual(existing ? { server: "other", tool: "footer" } : undefined);
      if (existing) expect(read()).toContain("# retained");
    } finally { await home.remove(); }
  }, 120_000);
}
