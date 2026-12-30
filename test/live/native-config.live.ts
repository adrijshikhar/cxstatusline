/** Exercise the production CLI with a private, stock Codex and no user PATH. */
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { version } from "../../package.json";
import { createHome } from "./home";
import { stockCodex } from "./stock";

delete process.env.CODEX_BIN;
const stock = await stockCodex(process.env.CODEX_VERSION ?? "latest");
const windows = process.platform === "win32";
const name = windows ? "cxstatusline.exe" : "cxstatusline";
const cli = join(import.meta.dir, "../../rust/provider/target/release", name);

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
      if (existing) {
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
      run(["doctor"]);
      run(["install"]);
      expect(read()).toBe(before);
      expect(statSync(staged).mtimeMs).toBe(installed.mtimeMs);
      run(["revert"]);
      expect(parsed().mcp_servers?.cxstatusline).toBeUndefined();
      expect(parsed().tui?.status_line_provider).toEqual(existing ? { server: "other", tool: "footer" } : undefined);
      if (existing) expect(read()).toContain("# retained");
    } finally { await home.remove(); }
  }, 120_000);
}
