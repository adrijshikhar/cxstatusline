//! Width of the narrowest Codex terminal in the working directory.
//! Never inspect the caller's terminal or block a read while looking for one.
use crate::background::Background;
use std::path::Path;

#[cfg(not(unix))]
pub(crate) fn read(_: &mut Background, _: Option<&Path>) -> Option<u64> {
    None
}

#[cfg(unix)]
pub(crate) use unix::read;

#[cfg(unix)]
mod unix {
    use super::*;
    use crate::process::{executable, run};
    use serde_json::{Value, json};
    use std::{
        path::PathBuf,
        process::Command,
        sync::atomic::AtomicBool,
        time::{Duration, Instant},
    };

    fn process_line(line: &str) -> Option<(&str, &str)> {
        let line = line.trim();
        let (pid, rest) = line.split_once(char::is_whitespace)?;
        let (tty, program) = rest.trim_start().split_once(char::is_whitespace)?;
        if !pid.bytes().all(|b| b.is_ascii_digit())
            || !tty.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'/')
            || Path::new(program.trim()).file_name()? != "codex"
        {
            return None;
        }
        Some((pid, tty))
    }

    fn resolved(path: &Path) -> PathBuf {
        path.canonicalize().unwrap_or_else(|_| path.into())
    }

    #[cfg(target_os = "linux")]
    fn folders(
        pids: &[&str],
        _: &AtomicBool,
        _: Instant,
    ) -> Option<std::collections::HashMap<String, PathBuf>> {
        Some(
            pids.iter()
                .filter_map(|pid| {
                    Some((
                        pid.to_string(),
                        std::fs::read_link(format!("/proc/{pid}/cwd")).ok()?,
                    ))
                })
                .collect(),
        )
    }

    #[cfg(not(target_os = "linux"))]
    fn folders(
        pids: &[&str],
        stop: &AtomicBool,
        deadline: Instant,
    ) -> Option<std::collections::HashMap<String, PathBuf>> {
        let mut command = Command::new(executable("lsof")?);
        command.env("LC_ALL", "en_US.UTF-8").args([
            "-a",
            "-d",
            "cwd",
            "-Fpn",
            "-p",
            &pids.join(","),
        ]);
        let answer = run(command, None, stop, deadline)?;
        if !(answer.status == Some(0) || answer.status == Some(1) && !answer.stdout.is_empty()) {
            return None;
        }
        let mut result = std::collections::HashMap::new();
        let mut pid = "";
        for line in answer.stdout.lines() {
            if let Some(id) = line.strip_prefix('p') {
                pid = id
            }
            if let Some(path) = line.strip_prefix('n') {
                result.insert(pid.to_string(), PathBuf::from(path));
            }
        }
        Some(result)
    }

    fn terminals(cwd: &Path, stop: &AtomicBool, deadline: Instant) -> Option<Value> {
        let mut command = Command::new(executable("ps")?);
        command.args([
            "-u",
            &rustix::process::getuid().as_raw().to_string(),
            "-o",
            "pid=,tty=,comm=",
        ]);
        let answer = run(command, None, stop, deadline)?;
        if answer.status != Some(0) {
            return None;
        }
        let candidates: Vec<_> = answer.stdout.lines().filter_map(process_line).collect();
        if candidates.is_empty() {
            return Some(json!([]));
        }
        let paths = folders(
            &candidates.iter().map(|p| p.0).collect::<Vec<_>>(),
            stop,
            deadline,
        )?;
        let wanted = resolved(cwd);
        let mut devices = vec![];
        for (pid, tty) in candidates {
            if paths.get(pid).is_some_and(|p| resolved(p) == wanted) {
                let path = format!("/dev/{tty}");
                if !devices.contains(&path) {
                    devices.push(path);
                }
            }
        }
        Some(json!(devices))
    }

    fn columns(tty: &str, stop: &AtomicBool, deadline: Instant) -> Option<Value> {
        let mut command = Command::new(executable("stty")?);
        command.args([
            if cfg!(target_os = "linux") {
                "-F"
            } else {
                "-f"
            },
            tty,
            "size",
        ]);
        let answer = run(command, None, stop, deadline)?;
        let mut fields = answer.stdout.split_whitespace();
        let rows = fields.next().and_then(|s| s.parse::<u64>().ok());
        let cols = fields.next().and_then(|s| s.parse::<u64>().ok());
        let valid = answer.status == Some(0) && rows.is_some() && fields.next().is_none();
        Some(json!(cols.filter(|n| valid && *n > 0)))
    }

    pub(crate) fn read(bg: &mut Background, cwd: Option<&Path>) -> Option<u64> {
        let cwd = cwd?.to_owned();
        let devices = bg.sample(
            format!("terminals:{}", cwd.display()),
            Duration::from_secs(10),
            move |stop, deadline| terminals(&cwd, stop, deadline),
        )?;
        devices
            .as_array()?
            .iter()
            .filter_map(|path| {
                let path = path.as_str()?.to_string();
                bg.sample(
                    format!("columns:{path}"),
                    Duration::from_secs(2),
                    move |stop, deadline| columns(&path, stop, deadline),
                )?
                .as_u64()
            })
            .min()
    }

    #[test]
    fn only_accepts_codex_with_a_terminal() {
        assert_eq!(
            process_line(" 435  ttys001  /with spaces/bin/codex"),
            Some(("435", "ttys001"))
        );
        assert_eq!(process_line(" 1 pts/0 codex"), Some(("1", "pts/0")));
        for bad in [
            "1 ?? codex",
            "1 ? codex",
            "1 ../tty codex",
            "1 pts/1 codex-other",
            "x pts/0 codex",
        ] {
            assert_eq!(process_line(bad), None);
        }
    }
}
