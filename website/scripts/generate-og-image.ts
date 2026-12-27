// From website/: bun scripts/generate-og-image.ts
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const banner = readFileSync(join(import.meta.dir, "../../docs/banner-dark.png"), "base64");
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(`<!doctype html>
    <style>
      body {
        margin: 0; padding: 36px; background: #0b0f14;
        background-image: radial-gradient(#233549 1px, transparent 1px);
        background-size: 20px 20px; color: #f0f6fc; font: 26px/1.6 monospace;
      }
      main { background: #10151d; border: 2px solid #263445; border-radius: 20px; overflow: hidden; }
      header { border-bottom: 1px solid #263445; padding: 12px 28px; color: #cdd9e5; text-align: center; font-size: 21px; }
      header::before {
        content: ""; position: absolute; left: 66px; top: 60px; width: 14px; height: 14px;
        border-radius: 50%; background: #ef6a65; box-shadow: 24px 0 #e8bf57, 48px 0 #61c454;
      }
      section { padding: 48px; }
      img { display: block; width: 830px; }
      h1 { font: bold 38px/1.3 monospace; margin: 30px 0 52px; }
      b { color: #7dd3fc; }
      footer { background: #0b0f14; border-top: 1px solid #263445; padding: 26px 48px; color: #8b949e; }
      .model { color: #61afef; } .context { color: #98c379; }
      .branch { color: #c678dd; } .usage { color: #e5c07b; }
    </style>
    <main>
      <header>Codex CLI</header>
      <section>
        <img alt="cxstatusline" src="data:image/png;base64,${banner}">
        <h1><b>›</b> Customize your Codex status line.</h1>
      </section>
      <footer>
        <span class="model">Model: Codex</span> | <span class="context">Context: 50k/200k (25%)</span><br>
        <span class="branch">git main</span> | <span class="usage">+42,-10</span> | <span class="model">Weekly: 12%</span>
      </footer>
    </main>`);
  await page.screenshot({ path: join(import.meta.dir, "../public/og-image.png") });
} finally {
  await browser.close();
}
