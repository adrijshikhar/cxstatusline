/** The stock Codex the live tests run: installed once per version into a temporary folder. */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";

import { windowsProfile } from "./home";

export const stockCache = join(tmpdir(), "cxstatusline-stock-codex");
const installs = new Map<string, Promise<string>>();

/** Only the harness self-test asks for CODEX_BIN. CODEX_VERSION always names a stock release. */
export async function stockCodex(version?: string): Promise<string> {
  if (version === "CODEX_BIN") {
    const chosen = process.env.CODEX_BIN;
    if (!chosen || !isAbsolute(chosen) || !statSync(chosen, { throwIfNoEntry: false })?.isFile()) {
      throw new Error("CODEX_BIN must be an absolute path to an existing file");
    }
    return chosen;
  }
  const wanted = version ?? process.env.CODEX_VERSION ?? "latest";
  const running = installs.get(wanted) ?? install(wanted);
  installs.set(wanted, running);
  return running;
}

async function npm(args: readonly string[], home: string): Promise<string> {
  // Launch npm through Node on Windows, without a cmd.exe shim or shell quoting.
  const node = Bun.which("node")!;
  const npm = process.platform === "win32" ? [node, join(dirname(node), "node_modules", "npm", "bin", "npm-cli.js")] : ["npm"];
  const proc = Bun.spawn([...npm, ...args], {
    cwd: home,
    env: { ...windowsProfile(home), HOME: home, PATH: process.env.PATH!, npm_config_cache: join(home, "..", "npm-cache") },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, errors, status] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  if (status !== 0) throw new Error(`npm ${args.join(" ")} failed: ${errors.trim()}`);
  return out.trim();
}

/** A broken download that reached the cache would be used by every later run. */
async function checkRuns(binary: string, version: string, home: string): Promise<void> {
  const proc = Bun.spawn([binary, "--version"], { cwd: home, env: { ...windowsProfile(home), HOME: home, CODEX_HOME: home, PATH: process.env.PATH! }, stdout: "pipe", stderr: "pipe" });
  const [out, errors, status] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  if (status !== 0 || out.trim() !== `codex-cli ${version}`) throw new Error(`the installed Codex ${version} does not run: ${(errors || out).trim()}`);
}

export function installedBinary(root: string): string {
  if (process.platform !== "win32") return join(root, "node_modules", ".bin", "codex");
  const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
  return join(root, "node_modules", "@openai", `codex-win32-${process.arch}`, "vendor", `${arch}-pc-windows-msvc`, "bin", "codex.exe");
}

/** Installs beside the final folder and renames, so another process never sees half an install. */
async function install(wanted: string): Promise<string> {
  mkdirSync(stockCache, { recursive: true });
  const staging = mkdtempSync(join(stockCache, "staging-"));
  try {
    const version = wanted === "latest" ? await npm(["view", "@openai/codex", "version"], staging) : wanted;
    if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) throw new Error(`not a Codex version: ${version}`);
    const target = join(stockCache, version);
    const binary = installedBinary(target);
    if (existsSync(binary)) return binary;
    await npm(["install", "--prefix", join(staging, "package"), "--ignore-scripts", "--no-audit", "--no-fund", `@openai/codex@${version}`], staging);
    await checkRuns(installedBinary(join(staging, "package")), version, staging);
    try {
      renameSync(join(staging, "package"), target);
    } catch (error) {
      // Another process installed the same version first; its copy is as good as ours.
      if (!existsSync(binary)) throw error;
    }
    return binary;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/**
 * Whether a command line is that of the Codex under test. An npm install runs a binary elsewhere
 * in its `node_modules`, under the folder's real path; a `CODEX_BIN` of its own runs as named.
 */
export function isUnderTest(codex: string): (command: string) => boolean {
  const folder = dirname(dirname(codex));
  const installed = folder.endsWith("node_modules") ? realpathSync(folder) : undefined;
  return (command) => command.includes(codex) || (installed !== undefined && command.includes(installed));
}
