import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { test, expect } from "bun:test";

const dist = join(import.meta.dir, "../dist");

/** Every script and style the page loads, at once or later, through the files that name each other. */
function assetsOf(page: string): Set<string> {
  const names = (text: string) => [...text.matchAll(/[\w.-]+\.(?:js|css)(?=["'`)])/g)].map(([name]) => name);
  const found = new Set<string>();
  const add = (text: string): void => {
    for (const name of names(text)) {
      if (found.has(name)) continue;
      let content: string;
      try { content = readFileSync(join(dist, "_astro", name), "utf8"); } catch { continue; }
      found.add(name);
      add(content);
    }
  };
  add(readFileSync(join(dist, page), "utf8"));
  return found;
}

function gzipBytes(files: Set<string>, extension: string): number {
  return [...files].filter((file) => file.endsWith(extension))
    .reduce((total, file) => total + gzipSync(readFileSync(join(dist, "_astro", file)), { level: 9 }).byteLength, 0);
}

test("the landing page's JavaScript and CSS stay within documented gzip budgets", () => {
  const files = assetsOf("index.html");
  expect([...files].some((file) => file.startsWith("playground."))).toBe(true);
  expect(gzipBytes(files, ".js")).toBeLessThanOrEqual(415000);
  expect(gzipBytes(files, ".css")).toBeLessThanOrEqual(8500);
});

test("the landing page loads nothing of the documentation's styles", () => {
  const docs = [...assetsOf("docs/index.html")].filter((file) => file.endsWith(".css"));
  expect(docs.length).toBeGreaterThan(0);
  expect(docs.filter((file) => assetsOf("index.html").has(file))).toEqual([]);
});
