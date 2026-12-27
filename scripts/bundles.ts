/**
 * The files of dist: cxstatusline.js, which only picks one of the others; main.js, the CLI; and
 * provider.js, the footer process Codex keeps running for hours. Node compiles all of a file it
 * loads, and the widgets carry their editors, so the footer has a file of its own in which ink
 * and React are stand-ins that throw when reached.
 */
import { join, resolve } from "node:path";
import type { BunPlugin } from "bun";

type Define = Record<string, string>;

const root = resolve(import.meta.dir, "..");

/** What the footer's modules import from each library. A name missing here fails the build. */
const EDITOR_IMPORTS: Record<string, readonly string[]> = {
  ink: ["Box", "Text", "useInput"],
  react: ["default", "useCallback", "useEffect", "useRef", "useState"],
  "react/jsx-dev-runtime": ["jsxDEV"],
};
const EDITOR_LIBRARY = /^(ink|ink-.*|react|react\/.*|react-dom|react-dom\/.*|react-devtools-core)$/;

function standIn(library: string): string {
  const exports = (EDITOR_IMPORTS[library] ?? []).map((name) => {
    const value = `reached(${JSON.stringify(`${library} ${name}`)})`;
    return name === "default" ? `export default ${value};` : `export const ${name} = ${value};`;
  });
  return `const reached = (name) => () => { throw new Error("the footer process has no " + name); };\n${exports.join("\n")}\n`;
}

const noEditor: BunPlugin = {
  name: "no-editor",
  setup(build) {
    build.onResolve({ filter: EDITOR_LIBRARY }, ({ path }) => ({ path, namespace: "no-editor" }));
    build.onLoad({ filter: /.*/, namespace: "no-editor" }, ({ path }) => ({ loader: "js", contents: standIn(path) }));
  },
};

/** Builds one file and returns what went into it. */
async function bundle(entrypoint: string, outdir: string, naming: string, define: Define, extra: { banner?: string; plugins?: BunPlugin[] }) {
  const result = await Bun.build({
    entrypoints: [entrypoint],
    outdir,
    naming,
    target: "node",
    format: "esm",
    define,
    minify: false,
    metafile: true,
    ...extra,
  });
  if (!result.success) throw new AggregateError(result.logs, `build of ${naming} failed`);
  if (!result.metafile) throw new Error("bundle metadata missing; cannot collect dependency licenses");
  return Object.keys(result.metafile.inputs);
}

/** A file built as the footer process is, without the editor's libraries. */
export function buildFooterBundle(entrypoint: string, outdir: string, naming: string, define: Define) {
  return bundle(entrypoint, outdir, naming, define, { plugins: [noEditor] });
}

/** Writes the three files, and returns everything that went into any of them. */
export async function buildBundles(outdir: string, define: Define): Promise<string[]> {
  const cli = await bundle(join(root, "src/cli.ts"), outdir, "main.js", define, {});
  const provider = await buildFooterBundle(join(root, "src/commands/provider.ts"), outdir, "provider.js", define);
  // Written last: an update builds over a working install, whose one file must not be replaced
  // before what the starter loads is there.
  const starter = await bundle(join(root, "src/start.ts"), outdir, "cxstatusline.js", define, { banner: "#!/usr/bin/env node" });
  return [...new Set([...cli, ...provider, ...starter])];
}
