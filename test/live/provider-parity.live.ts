/** Built providers in disposable stock Codex sessions. No developer binary or credentials. */
import { expect, test } from "bun:test";
import { createHome, runCodex, type Step } from "./harness";
import { colorProblems, footerCells, footerLines, textOf, textProblem } from "./footer-screen";
import { comparisonProvider, writeSettings } from "./footer-setup";
import { stockCodex } from "./stock";

delete process.env.CODEX_BIN;
const codex = await stockCodex(process.env.CODEX_VERSION ?? "latest");
const columns = 100;

for (const runtime of ["Node", "Rust"] as const) {
  for (const observe of [false, true]) {
    test(`${runtime} ${observe ? "through the relay" : "direct"} before and after a reply`, async () => {
      const home = createHome();
      try {
        writeSettings(home, { version: 3, lines: [[{ id: "0", type: "model" }]], flexMode: "full" });
        const provider = comparisonProvider(home, runtime, observe);
        const visible: Step = {
          label: "model in the footer",
          waitUntil(screen) {
            const [line] = footerLines(screen);
            if (!line || !/^Model: GPT-5\.6[ -]Terra$/.test(line.trim())) return false;
            if (!observe) return true;
            const tree = provider.tree();
            return tree !== undefined && textOf(tree) === line.trim() && !textProblem(screen, tree, columns);
          },
        };
        const result = await runCodex({
          home, codex, columns, rows: 30, config: provider.config,
          steps: [
            visible, { send: "hello there" }, { waitFor: "› hello there" },
            // Codex treats Enter immediately following the text as a pasted newline.
            { pause: 400 }, { run: provider.clear }, { send: "\r" },
            { waitFor: "Mock reply 1" }, { waitGone: "esc to interrupt" }, visible,
          ],
        });
        const running = result.processes.some(command => command.includes(provider.script));
        if (result.failed) {
          // Only fixed diagnostic categories. Never print a session, request or command line.
          const tree = provider.tree();
          const line = footerLines(result.screen)[0] ?? "";
          const model = /^Model: GPT-5\.6[ -]Terra$/.test(line.trim());
          const prefix = line.length - line.trimStart().length;
          const diagnostics = {
            prefix, suffix: line.length - line.trimEnd().length,
            trimmedMatch: model && tree && line.trim() === textOf(tree),
            modelColor: model && footerCells(result.view, result.screen)[0]?.[prefix]?.fg,
            running, observed: tree !== undefined, matched: tree && !textProblem(result.screen, tree, columns),
            footerRows: footerLines(result.screen).length, label: result.screen.includes("Model: GPT"),
            failedFooter: result.screen.includes("footer failed"), reply: result.screen.includes("Mock reply 1"),
            mcpError: /MCP.*fail/i.test(result.screen),
          };
          throw new Error(`${result.failed}: ${JSON.stringify(diagnostics)}`);
        }
        expect(running).toBe(true);
        expect(result.leftovers).toEqual([]);
        if (observe) expect(colorProblems(result.view, result.screen, provider.tree()!, columns)).toEqual([]);
      } finally {
        await home.remove();
      }
    }, 90_000);
  }
}
