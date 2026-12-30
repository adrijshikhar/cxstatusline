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

pub(super) fn stock(paths: &Paths, patched: bool) -> Result<PathBuf> {
    let mut bins = vec![];
    if patched
        && let Some(target) =
            record(&paths.state.join("state.json"))["launcher_restore"]["target"].as_str()
    {
        bins.push(PathBuf::from(target))
    }
    let executable = if cfg!(windows) { "codex.exe" } else { "codex" };
    bins.push(paths.home.join(".local/bin").join(executable));
    bins.extend(
        env::split_paths(&env::var_os("PATH").unwrap_or_default()).map(|dir| dir.join(executable)),
    );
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
    let npx = process::executable("npx").ok_or("npx is required to remove the patched Codex")?;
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

fn running(copies: &[PathBuf]) -> Result<bool> {
    use sysinfo::{ProcessesToUpdate, System};
    let mut system = System::new().map_err(|_| "cannot inspect running programs")?;
    if system.refresh_processes(ProcessesToUpdate::All, true) == 0 {
        return Err("cannot inspect running programs".into());
    }
    Ok(system
        .processes()
        .values()
        .filter_map(|p| p.exe())
        .any(|exe| copies.iter().any(|dir| exe.starts_with(dir))))
}

// Never infer permission to interrupt an ongoing conversation from install -y.
pub(super) fn cleanup(paths: &Paths, bin: Option<&Path>) -> Result<()> {
    let old = copies(paths)?;
    if old.is_empty() {
        return Ok(());
    }
    let leave = "old patched background server retained. Stop it with codex app-server daemon stop and retry";
    if running(&old)? {
        let Some(bin) = bin else {
            return Err(leave.into());
        };
        if !approve("Stop the patched Codex background server? This can interrupt running work.") {
            return Err(leave.into());
        }
        let mut cmd = Command::new(bin);
        cmd.args(["app-server", "daemon", "stop"]);
        process::execute(cmd, None, &STOP, Instant::now() + Duration::from_secs(60))?;
        if running(&old)? {
            return Err(leave.into());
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
    println!("Removed the old patched background server copy.");
    Ok(())
}
