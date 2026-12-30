#!/usr/bin/env node
// Compatibility entry point for older Codex registrations that explicitly run Node.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";

const { platform, arch } = process;
const name = platform === "win32" ? "cxstatusline.exe" : "cxstatusline";
const dist = dirname(realpathSync(new URL(import.meta.url)));
const binary = join(dist, "bin", platform + "-" + arch, name);
const args = process.argv.slice(2);
function failed() {
  process.stderr.write("cxstatusline: native executable unavailable for " + platform + "-" + arch + ". Reinstall cxstatusline.\n");
  process.exitCode = args.length === 1 && args[0] === "hook" ? 0 : 1;
}

try {
  // execve can abort the entire Node process on failure, before JS can
  // catch it. Verify the installed bytes and permissions first.
  const manifest = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"));
  const entry = manifest.binaries.find(item => item.platform === platform + "-" + arch);
  if (!entry || !lstatSync(binary).isFile()) throw new Error();
  accessSync(binary, constants.X_OK);
  if (createHash("sha256").update(readFileSync(binary)).digest("hex") !== entry.sha256) throw new Error();
  if (platform !== "win32" && !process.versions.bun && typeof process.execve === "function") {
    process.execve(binary, [binary, ...args], process.env);
  } else {
    const child = spawn(binary, args, { stdio: "inherit" });
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
    child.once("error", failed);
    child.once("exit", (code, signal) => {
      process.exitCode = code ?? (signal === "SIGINT" ? 130 : 143);
    });
  }
} catch {
  failed();
}
