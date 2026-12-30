// npm reads a bin's shebang before generating its Windows shims. Replace only
// our own launcher before linking, so neither Node nor sh is used at runtime.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

const root = path.resolve(__dirname, "..");
if (process.platform === "win32" && !fs.existsSync(path.join(root, "rust/provider/Cargo.toml"))) {
  const dist = path.join(root, "dist");
  const platform = "win32-" + process.arch;
  const manifest = JSON.parse(fs.readFileSync(path.join(dist, "manifest.json"), "utf8"));
  const entry = manifest.binaries.find(item => item.platform === platform);
  const binary = path.join(dist, "bin", platform, "cxstatusline.exe");
  if (platform !== "win32-x64" || !entry || !fs.lstatSync(binary).isFile() ||
      createHash("sha256").update(fs.readFileSync(binary)).digest("hex") !== entry.sha256) {
    throw new Error("cxstatusline: native executable unavailable for " + platform);
  }
  const launcher = path.join(dist, "cxstatusline.cmd");
  const batch = String.raw`@echo off
setlocal DisableDelayedExpansion
set "binary=%~dp0bin\win32-x64\cxstatusline.exe"
if not exist "%binary%" goto failed
"%SystemRoot%\System32\certutil.exe" -hashfile "%binary%" SHA256 2>nul | "%SystemRoot%\System32\findstr.exe" /i /x /c:"${entry.sha256}" >nul
if errorlevel 1 goto failed
"%binary%" %*
exit /b %errorlevel%
:failed
echo cxstatusline: native executable unavailable for win32-x64. Reinstall cxstatusline. 1>&2
if "%~1"=="hook" if "%~2"=="" exit /b 0
exit /b 1
`;
  fs.writeFileSync(launcher + ".new", batch.replaceAll("\n", "\r\n"), { flag: "wx" });
  fs.renameSync(launcher + ".new", launcher);
}
