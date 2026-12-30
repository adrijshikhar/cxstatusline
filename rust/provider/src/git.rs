//! Git commands for one background refresh. Never run a shell or search the working directory.
use process_wrap::std::*;
use std::collections::BTreeSet;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use std::{env, thread};

const LIMIT: u64 = 64 * 1024;
const HARDEN: &[&str] = &[
    "-c",
    "core.fsmonitor=",
    "-c",
    "safe.bareRepository=explicit",
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "diff.autoRefreshIndex=false",
];

pub fn executable() -> Option<PathBuf> {
    env::split_paths(&env::var_os("PATH")?)
        .filter(|p| p.is_absolute())
        .map(|p| p.join(if cfg!(windows) { "git.exe" } else { "git" }))
        .find(|file| {
            let Ok(meta) = file.metadata() else {
                return false;
            };
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                if meta.permissions().mode() & 0o111 == 0 {
                    return false;
                }
            }
            meta.is_file()
        })
}

pub struct Git<'a> {
    pub bin: &'a Path,
    pub cwd: &'a Path,
    pub stop: &'a AtomicBool,
    pub deadline: Instant,
}

impl Git<'_> {
    fn cancelled(&self) -> bool {
        self.stop.load(Ordering::Relaxed) || Instant::now() >= self.deadline
    }

    fn command(&self, overrides: &[String], args: &[&str]) -> Option<(i32, String)> {
        if self.cancelled() {
            return None;
        }
        let mut command = CommandWrap::with_new(self.bin, |cmd| {
            cmd.args(HARDEN)
                .args(overrides)
                .args(args)
                .current_dir(self.cwd)
                .env("GIT_OPTIONAL_LOCKS", "0")
                .env("GIT_NO_LAZY_FETCH", "1")
                .env("GIT_ALLOW_PROTOCOL", "")
                .env("GIT_TERMINAL_PROMPT", "0")
                .env("LC_ALL", "C")
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null());
        });
        #[cfg(unix)]
        command.wrap(ProcessGroup::leader());
        #[cfg(windows)]
        command.wrap(JobObject);
        let mut child = command.spawn().ok()?;
        // Drain concurrently, including when the child writes more than the OS pipe can hold.
        let stdout = child.stdout().take()?;
        let reader = thread::Builder::new().spawn(move || {
            let mut out = String::new();
            stdout.take(LIMIT + 1).read_to_string(&mut out)?;
            Ok::<_, std::io::Error>(out)
        });
        if let Ok(reader) = reader {
            while !self.cancelled() {
                if reader.is_finished() {
                    let Ok(Ok(out)) = reader.join() else { break };
                    if out.len() > LIMIT as usize {
                        break;
                    }
                    while !self.cancelled() {
                        match child.try_wait() {
                            Ok(Some(status)) => return Some((status.code()?, out)),
                            Ok(None) => thread::sleep(Duration::from_millis(2)),
                            Err(_) => break,
                        }
                    }
                    break;
                }
                thread::sleep(Duration::from_millis(2));
            }
        }
        let _ = child.start_kill();
        let _ = child.wait();
        None
    }

    pub fn branch(&self) -> Option<String> {
        let (code, name) = self.command(&[], &["symbolic-ref", "HEAD"])?;
        if code == 0 && !name.trim_end().is_empty() {
            return Some(name.trim_end().trim_start_matches("refs/heads/").to_owned());
        }
        let colocated = self
            .cwd
            .ancestors()
            .find(|p| p.join(".git").exists())
            .is_some_and(|p| p.join(".jj").is_dir());
        if !colocated {
            let (code, sha) = self.command(&[], &["rev-parse", "--short", "HEAD"])?;
            if code == 0 {
                return Some(format!("({})", sha.trim_end()));
            }
        }
        Some("no git".into())
    }

    fn diff(&self, cached: bool) -> Option<(u64, u64)> {
        // Recheck before each worktree command. An incomplete lookup must never permit a diff.
        let overrides = match self.command(
            &[],
            &[
                "config",
                "--includes",
                "--show-scope",
                "-z",
                "--get-regexp",
                r"^(filter|lfs\.extension)\.",
            ],
        )? {
            (1, out) if out.is_empty() => vec![],
            (0, out) => filter_overrides(&out)?,
            _ => return None,
        };
        let mut args = vec![
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--ignore-submodules=dirty",
        ];
        if cached {
            args.push("--cached");
        }
        args.push("--shortstat");
        let (0, stat) = self.command(&overrides, &args)? else {
            return None;
        };
        let mut counts = (0, 0);
        for part in stat.split(',') {
            let mut fields = part.split_whitespace();
            let Some(number) = fields.next() else {
                continue;
            };
            match fields.next() {
                Some(s) if s.starts_with("insertion") => counts.0 = number.parse().ok()?,
                Some(s) if s.starts_with("deletion") => counts.1 = number.parse().ok()?,
                _ => {}
            }
        }
        Some(counts)
    }

    pub fn changes(&self) -> Option<(u64, u64)> {
        let (a, b) = self.diff(false)?;
        let (c, d) = self.diff(true)?;
        Some((a.checked_add(c)?, b.checked_add(d)?))
    }
}

// Local drivers can execute repository-selected programs. The prototype disables
// them even for a local LFS or git-crypt installation. Keep global settings intact.
fn filter_overrides(output: &str) -> Option<Vec<String>> {
    let mut names = BTreeSet::new();
    let mut fields = output.strip_suffix('\0')?.split('\0');
    while let Some(scope) = fields.next() {
        let entry = fields.next()?;
        if !matches!(scope, "local" | "worktree") {
            continue;
        }
        let key = entry.split('\n').next()?;
        if key.starts_with("lfs.extension.") {
            names.insert("lfs");
        } else {
            let (name, field) = key.strip_prefix("filter.")?.rsplit_once('.')?;
            if !matches!(field, "process" | "clean" | "smudge") {
                continue;
            }
            if name.contains(['=', '\n', '\u{fffd}']) {
                return None;
            }
            names.insert(name);
        }
    }
    let mut args = vec![];
    for name in names {
        for key in ["clean=", "smudge=", "process=", "required=false"] {
            args.push("-c".into());
            args.push(format!("filter.{name}.{key}"));
        }
    }
    Some(args)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn override_local_commands_and_refuse_ambiguous_or_incomplete_config() {
        let out = "global\0filter.good.clean\nfoo\0local\0filter.my.driver.process\nhelper\0worktree\0lfs.extension.ext.clean\nother\0";
        let args = filter_overrides(out).unwrap();
        assert!(args.contains(&"filter.my.driver.process=".to_owned()));
        assert!(args.contains(&"filter.my.driver.required=false".to_owned()));
        assert!(args.contains(&"filter.lfs.clean=".to_owned()));
        assert!(!args.iter().any(|arg| arg.contains("good")));
        assert!(filter_overrides("local\0filter.ambiguous=name.clean\nfoo\0").is_none());
        assert!(filter_overrides("local\0filter.bad.clean\nfoo").is_none());
    }
}
