import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";
import starlight from "@astrojs/starlight";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import { sidebar } from "./src/docs/sidebar.mjs";

const local = (path) => fileURLToPath(new URL(path, import.meta.url));

const INK_WEB = local("./node_modules/ink-web/dist/index.js");
/** The aliases below are for the editor in the browser. Starlight runs while the site is built and needs the real modules. */
const REAL_MODULES = new Map([
  [local("./src/fs-promises.ts"), "node:fs/promises"],
  [local("./src/fs.ts"), "node:fs"],
  [local("./src/path-shim.ts"), "node:path"],
]);
const serverModules = {
  name: "server-modules",
  enforce: "pre",
  applyToEnvironment: (environment) => environment.name !== "client",
  resolveId(id, importer) {
    if (id === INK_WEB) return local("./src/docs/no-ink.ts");
    const real = REAL_MODULES.get(id);
    return real && importer?.includes("/node_modules/") ? `\0real:${real}` : undefined;
  },
  load(id) {
    if (!id.startsWith("\0real:")) return undefined;
    const name = id.slice("\0real:".length);
    const names = Object.keys(process.getBuiltinModule(name)).filter((key) => key !== "default");
    return `const real = process.getBuiltinModule(${JSON.stringify(name)});\nexport default real;\nexport const { ${names.join(", ")} } = real;`;
  },
};
/**
 * In the browser the documentation has a copy of the renderer to itself, without Ink and its terminal, which only the
 * editor on the landing page needs. The two pages then do not load each other's code.
 */
const DOCS_COPY = "?docs";
const rendererForDocs = {
  name: "renderer-for-docs",
  enforce: "pre",
  applyToEnvironment: (environment) => environment.name === "client",
  async resolveId(id, importer, options) {
    if (!importer || !(importer.endsWith(DOCS_COPY) || importer.startsWith(local("./src/docs/")))) return undefined;
    if (id === INK_WEB) return local("./src/docs/no-ink.ts");
    if (!id.startsWith(".")) return undefined;
    const found = await this.resolve(id, importer.replace(DOCS_COPY, ""), { ...options, skipSelf: true });
    const shared = found && /\.tsx?$/.test(found.id) && (found.id.startsWith(local("../src/")) || found.id === local("./src/settings-store.ts"));
    return shared ? found.id + DOCS_COPY : found;
  },
};
/** Lucide's "copy", as on the other buttons. */
const COPY_ICON = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect width='14' height='14' x='8' y='8' rx='2' ry='2'/%3E%3Cpath d='M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'/%3E%3C/svg%3E")`;

const SITE = process.env.SITE_URL || "https://cxstatusline.adrijshikhar.dev";

export default defineConfig({
  site: SITE,
  output: "static",
  integrations: [react(), sitemap(), starlight({
    title: "cxstatusline docs",
    favicon: "/favicon.svg",
    head: [{ tag: "meta", attrs: { property: "og:image", content: new URL("/og-image.png", SITE).href } }],
    expressiveCode: { defaultProps: { frame: "none" }, styleOverrides: { borderRadius: "0.65rem", frames: { copyIcon: COPY_ICON, inlineButtonBackground: "transparent", inlineButtonBorderOpacity: "1", tooltipSuccessBackground: "#1d4f70", tooltipSuccessForeground: "#fff" } } },
    sidebar,
    customCss: ["./src/styles/docs.css", "./src/styles/components.css"],
    social: [{ icon: "github", label: "GitHub", href: "https://github.com/adrijshikhar/cxstatusline" }],
    components: {
      SiteTitle: "./src/docs/SiteTitle.astro",
      ThemeProvider: "./src/docs/DarkTheme.astro",
      Header: "./src/docs/Header.astro",
      Sidebar: "./src/docs/Sidebar.astro",
      Footer: "./src/docs/PageFooter.astro",
    },
  })],
  devToolbar: { enabled: false },
  vite: {
    plugins: [serverModules, rendererForDocs, tailwindcss()],
    resolve: {
      dedupe: ["react", "react-dom", "react-reconciler", "scheduler"],
      alias: [
        { find: /^ink$/, replacement: INK_WEB },
        { find: /^(node:)?fs\/promises$/, replacement: local("./src/fs-promises.ts") },
        { find: /^(node:)?fs$/, replacement: local("./src/fs.ts") },
        { find: /^(node:)?(os|child_process|crypto)$/, replacement: local("./src/node-shims.ts") },
        { find: /^(node:)?path$/, replacement: local("./src/path-shim.ts") },
      ],
    },
    define: {
      "process.env.CXSTATUSLINE_WEB": '"1"',
      "process.env.NODE_ENV": JSON.stringify(process.env.NODE_ENV || "production"),
      "process.argv": "[]",
      "process.platform": '"browser"',
      "process.pid": "0",
      "process.stdout": "{}",
      "process.on": "undefined",
      "process.execPath": '""',
    },
    // The dev server looks for packages here before the first page, instead of reloading it when it finds them.
    optimizeDeps: { entries: ["src/docs/*.tsx"] },
    build: { target: "esnext" },
  },
});
