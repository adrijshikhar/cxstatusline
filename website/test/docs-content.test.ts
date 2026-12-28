/** The documentation has to name everything cxstatusline offers. It reads the pages as they were built. */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildMainMenuItems } from "../../src/tui/components/MainMenu";
import { TERMINAL_WIDTH_OPTIONS } from "../../src/tui/components/TerminalWidthMenu";
import { PowerlineConfigSchema } from "../../src/types/PowerlineConfig";
import { SettingsSchema } from "../../src/types/Settings";
import { WidgetItemSchema } from "../../src/types/Widget";
import { getPowerlineThemes } from "../../src/utils/colors";
import { WIDGET_MANIFEST } from "../../src/utils/widget-manifest";
import { getWidget } from "../../src/utils/widgets";
import { pageOf } from "../src/docs/pages";
import { themeName } from "../src/docs/theme-name";
import { keysOf } from "../src/docs/widget-keys";

const dist = join(import.meta.dir, "../dist");
const pages = new Map(readdirSync(join(dist, "docs"), { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith("index.html"))
  .map((file) => [`/docs/${file.replace(/index\.html$/, "")}`, readFileSync(join(dist, "docs", file), "utf8").replaceAll("&#x27;", "'")]));
const page = (path: string): string => pages.get(path)!;
/** The text a reader sees. */
function textOf(html: string): string {
  const shown = new HTMLRewriter().on("script, style", { element: (element) => { element.remove(); } }).transform(html);
  let text = "";
  new HTMLRewriter().on("*", { text: (chunk) => { text += chunk.text; } }).transform(shown);
  return text.replaceAll("&amp;", "&");
}
const codes = (path: string): string[] => [...page(path).matchAll(/<code[^>]*>([^<]+)<\/code>/g)].map(([, code]) => code!);

describe("the documentation is complete", () => {
  test("only what a reader sees counts as text", () => {
    expect(textOf("<p>Save &amp; Exit</p><script>hidden</script><style>hidden</style>")).toBe("Save & Exit");
  });

  test("every page has a text, a title and a description of its own", () => {
    expect(pages.size).toBe(23);
    const descriptions = [...pages.values()].map((html) => /<meta name="description" content="([^"]+)"/.exec(html)![1]);
    expect(new Set(descriptions).size).toBe(pages.size);
    for (const [path, html] of pages) expect(textOf(/<div class="sl-markdown-content">.*<\/main>/s.exec(html)![0]).length, path).toBeGreaterThan(500);
  });

  test("a shared link has a picture, and a wrong address a page that says so", () => {
    const image = new URL("/og-image.png", process.env.SITE_URL || "https://cxstatusline.adrijshikhar.dev").href;
    for (const [path, html] of pages) expect(html, path).toContain(`<meta property="og:image" content="${image}"`);
    const missing = readFileSync(join(dist, "404.html"), "utf8");
    expect(textOf(missing)).toContain("Page not found");
    const text = /<div class="sl-markdown-content">.*<\/main>/s.exec(missing)![0];
    for (const to of ["/docs/", "/docs/widgets/", "/"]) expect(text).toContain(`href="${to}"`);
    expect(missing).not.toContain("data-pagefind-body");
    const sitemap = readFileSync(join(dist, "sitemap-0.xml"), "utf8");
    expect(sitemap).not.toMatch(/<loc>https?:\/\/[^/]+\/404(?:\.html|\/)?<\/loc>/);
  });

  test("every widget has an example with all its keys, where the list of widgets says it is", () => {
    for (const { type } of WIDGET_MANIFEST) {
      if (type === "separator" || type === "flex-separator") continue;
      const [path, id] = pageOf(type).split("#");
      const name = getWidget(type)!.getDisplayName();
      expect(page(path!), type).toContain(`id="${id}"`);
      const example = page(path!).split('class="ex not-content"').find((part) => part.includes(`aria-label="Keys of ${name}"`));
      expect(example, type).toBeDefined();
      for (const { key, name: label } of keysOf({ id: "x", type })) expect(example!, `${type} ${key}`).toContain(`<kbd>${key}</kbd>${label}`);
      expect(page("/docs/widgets/"), type).toContain(`href="${pageOf(type)}"`);
    }
  });

  test("every example has a text before it that says what the widget shows", () => {
    for (const [path, html] of pages) {
      if (!path.startsWith("/docs/widgets/") || path === "/docs/widgets/") continue;
      const shown = new HTMLRewriter().on("script, style", { element: (element) => { element.remove(); } }).transform(html);
      const examples = shown.split(/<astro-island[^>]*Example[^>]*>/).slice(0, -1);
      expect(examples.length, path).toBeGreaterThan(0);
      for (const before of examples) expect(before.trimEnd().slice(-60), path).toEndWith("</p>");
    }
  });

  test("a page has a list of its headings only when there is something to choose from", () => {
    for (const [path, html] of pages) {
      const headings = html.match(/<h2 id="(?!starlight__|side-)[^"]+"/g)?.length ?? 0;
      expect(html.includes("data-has-toc"), `${path} with ${headings} headings`).toBe(headings > 1);
    }
  });

  test("every entry of the main menu, every theme and every width is explained", () => {
    const menu = textOf(/<div class="sl-markdown-content">.*<\/main>/s.exec(page("/docs/editor/"))![0]);
    for (const item of buildMainMenuItems()) if (typeof item !== "string" && item.label) expect(menu).toContain(item.label);
    for (const theme of getPowerlineThemes()) if (theme !== "custom") expect(textOf(page("/docs/editor/powerline/"))).toContain(themeName(theme));
    expect(codes("/docs/editor/terminal-width/")).toEqual(expect.arrayContaining([...TERMINAL_WIDTH_OPTIONS]));
  });

  test("every field of settings.json is explained", () => {
    const explained = codes("/docs/reference/settings/");
    for (const schema of [SettingsSchema, WidgetItemSchema, PowerlineConfigSchema]) for (const field of Object.keys(schema.shape)) expect(explained).toContain(field);
  });

  test("every command is explained", () => {
    const cli = readFileSync(join(import.meta.dir, "../../test/features.test.ts"), "utf8");
    const names = /"\(no command\)", ([^\]]+?),?\s*\]/.exec(cli)![1]!.split(",").map((name) => name.trim().replaceAll('"', ""));
    expect(names).toContain("doctor");
    for (const name of names) expect(codes("/docs/reference/commands/")).toContain(`cxstatusline ${name}`);
  });

  test("no link leads nowhere", () => {
    for (const [path, html] of pages) for (const [, target] of html.matchAll(/href="(\/docs\/[^"]*|#[^"]+)"/g)) {
      const [to, id] = target!.startsWith("#") ? [path, target!.slice(1)] : target!.split("#");
      expect(pages.has(to!), `${path} links to ${target}`).toBe(true);
      if (id) expect(page(to!).includes(`id="${id}"`), `${path} links to ${target}`).toBe(true);
    }
  });
});
