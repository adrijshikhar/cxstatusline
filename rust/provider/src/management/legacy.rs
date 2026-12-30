//! Identify the retired patched layout without ever starting its launcher.
use super::{Paths, Result, STOP, approve};
use crate::process;
use serde_json::Value;
use std::{
    env, fs,
    io::Read,
    path::{Path, PathBuf},
    process::Command,
    time::{Duration, Instant},
};

fn wrapper(path: &Path) -> bool {
    let mut header = [0; 256];
    let Ok(n) = fs::File::open(path).and_then(|mut file| file.read(&mut header)) else {
        return false;
    };
    String::from_utf8_lossy(&header[..n])
        .lines()
        .take(3)
        .any(|s| matches!(s, "# cxstatusline-wrapper v1" | "# cxstatusline-wrapper v2"))
}

fn launcher(paths: &Paths) -> bool {
    let p = paths.home.join(".local/bin/codex");
    p.symlink_metadata().is_ok_and(|m| m.is_file()) && wrapper(&p)
}

pub(super) fn present(paths: &Paths) -> bool {
    let root = paths.home.join(".local/libexec/cxstatusline");
    launcher(paths)
        || root.join("current").symlink_metadata().is_ok()
        || root.join("codex").exists()
        || fs::read_dir(root.join("generations")).is_ok_and(|mut files| files.next().is_some())
        || fs::read_to_string(paths.codex.join("hooks.json"))
            .is_ok_and(|text| text.contains("cxstatusline: checking Codex version"))
}

fn record(path: &Path) -> Value {
    fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

// Never ask a shell or the working directory to resolve a program. npm on
// Windows puts a .cmd shim on PATH rather than exposing the vendor executable.
fn candidates(dir: &Path, name: &str) -> Vec<PathBuf> {
    if !dir.is_absolute() {
        return vec![];
    }
    if cfg!(windows) {
        vec![
            dir.join(format!("{name}.exe")),
            dir.join(format!("{name}.cmd")),
        ]
    } else {
        vec![dir.join(name)]
    }
}

fn search(name: &str) -> impl Iterator<Item = PathBuf> {
    let paths = env::var_os("PATH").unwrap_or_default();
    env::split_paths(&paths)
        .flat_map(|p| candidates(&p, name))
        .collect::<Vec<_>>()
        .into_iter()
}

pub(crate) fn package_tool(name: &str) -> Option<PathBuf> {
    #[cfg(unix)]
    {
        process::executable(name)
    }
    #[cfg(windows)]
    {
        search(name).find(|p| p.is_file())
    }
}

pub(super) fn stock(paths: &Paths, patched: bool) -> Result<PathBuf> {
    let mut bins = vec![];
    if patched
        && let Some(target) =
            record(&paths.state.join("state.json"))["launcher_restore"]["target"].as_str()
    {
        bins.push(PathBuf::from(target))
    }
    bins.extend(candidates(&paths.home.join(".local/bin"), "codex"));
    bins.extend(search("codex"));
    let legacy = paths
        .home
        .join(".local/libexec/cxstatusline")
        .canonicalize()
        .ok();
    for path in bins {
        if !path.is_absolute() || !path.is_file() {
            continue;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if path.metadata()?.permissions().mode() & 0o111 == 0 {
                continue;
            }
        }
        let real = path.canonicalize()?;
        if !legacy.as_ref().is_some_and(|p| real.starts_with(p)) && !wrapper(&real) {
            return Ok(path);
        }
    }
    Err("stock Codex was not found. Install Codex 0.178.0 or later".into())
}

pub(super) fn undo(paths: &Paths) -> Result<()> {
    let npx = package_tool("npx").ok_or("npx is required to remove the patched Codex")?;
    paths.backup()?;
    println!("Restoring stock Codex with npx --yes cxstatusline@0.26.0 revert.");
    let mut cmd = Command::new(npx);
    cmd.current_dir(&paths.home)
        .env("npm_config_engine_strict", "false")
        .args(["--yes", "cxstatusline@0.26.0", "revert"]);
    if !process::run(cmd, None, &STOP, Instant::now() + Duration::from_secs(120))
        .is_some_and(|result| result.status == Some(0))
        || launcher(paths)
    {
        return Err("legacy revert failed. Run cd ~ && npx --yes cxstatusline@0.26.0 revert before trying again".into());
    }
    println!("Codex may ask once to review your other hooks.");
    Ok(())
}

pub(super) fn copies(paths: &Paths) -> Result<Vec<PathBuf>> {
    let mut parent = paths.codex.clone();
    for part in ["packages", "app-server-daemon", "releases"] {
        parent.push(part);
        if !parent.try_exists()? || !parent.symlink_metadata()?.is_dir() {
            return Ok(vec![]);
        }
    }
    let mut found = vec![];
    for release in fs::read_dir(&parent)? {
        let release = release?;
        let meta = release.path().join("installation.json");
        if release.file_type()?.is_dir()
            && meta.symlink_metadata().is_ok_and(|m| m.is_file())
            && record(&meta)["provenance"]["cxVersion"].is_string()
        {
            found.push(release.path().canonicalize()?);
        }
    }
    found.sort();
    let current = parent.with_file_name("current");
    if current.symlink_metadata().is_ok()
        && (!current.is_symlink() || !current.canonicalize().is_ok_and(|p| found.contains(&p)))
    {
        found.clear()
    }
    Ok(found)
}

// Restrict any signals to processes whose executable is inside a release
// positively identified by installation.json, never to names or arguments.
fn running(copies: &[PathBuf], signal: Option<sysinfo::Signal>) -> Result<bool> {
    use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
    let mut system = System::new().map_err(|_| "cannot inspect running programs")?;
    let query = ProcessRefreshKind::nothing()
        .with_exe(UpdateKind::Always)
        .without_tasks();
    if system.refresh_processes_specifics(ProcessesToUpdate::All, true, query) == 0 {
        return Err("cannot inspect running programs".into());
    }
    let mut any = false;
    for proc in system.processes().values() {
        let Some(exe) = proc.exe() else { continue };
        if proc.pid().as_u32() != std::process::id()
            && copies.iter().any(|dir| exe.starts_with(dir))
        {
            any = true;
            if let Some(signal) = signal {
                proc.kill_with(signal);
            }
        }
    }
    Ok(any)
}

// A stopped daemon can leave its updater behind. Only an explicit exit code
// of one for daemon version identifies that case without asking for consent.
fn stop(paths: &Paths, bin: &Path, old: &[PathBuf]) -> Result<bool> {
    let daemon = |action: &str| {
        let mut cmd = Command::new(bin);
        cmd.args(["app-server", "daemon", action]);
        process::run(cmd, None, &STOP, Instant::now() + Duration::from_secs(60))
            .and_then(|a| a.status)
    };
    if daemon("version") != Some(1)
        && !approve("Stop the patched Codex background server? This can interrupt running work.")
    {
        return Ok(false);
    }
    daemon("stop");
    for signal in [sysinfo::Signal::Term, sysinfo::Signal::Kill] {
        if STOP.load(std::sync::atomic::Ordering::Relaxed) || copies(paths)? != old {
            return Ok(false);
        }
        if !running(old, Some(signal))? {
            return Ok(true);
        }
        for _ in 0..30 {
            std::thread::sleep(Duration::from_millis(100));
            if !running(old, None)? {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

// Never infer permission to interrupt an ongoing conversation from install -y.
pub(super) fn cleanup(paths: &Paths, bin: Option<&Path>) -> Result<()> {
    let old = copies(paths)?;
    if old.is_empty() {
        return Ok(());
    }
    if running(&old, None)? {
        let Some(bin) = bin else {
            return Err("Patched background server retained. Run `codex app-server daemon stop`, then `cxstatusline revert`.".into());
        };
        if !stop(paths, bin, &old)? {
            return Err("Patched background server retained. Once your work is finished, run `codex app-server daemon stop`, then `cxstatusline install`.".into());
        }
    }
    if old != copies(paths)? {
        return Err("daemon releases changed during cleanup".into());
    }
    let current = paths.codex.join("packages/app-server-daemon/current");
    if current.is_symlink() {
        fs::remove_file(current)?
    }
    for copy in old {
        fs::remove_dir_all(copy)?
    }
    println!("Successfully removed the copy of the patched Codex used by the background server.");
    Ok(())
}
