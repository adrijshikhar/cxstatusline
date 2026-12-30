use crate::process;
use std::{
    collections::BTreeSet, path::Path, process::Command, sync::atomic::AtomicBool, time::Instant,
};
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

pub struct Git<'a> {
    pub bin: &'a Path,
    pub cwd: &'a Path,
    pub stop: &'a AtomicBool,
    pub deadline: Instant,
}

impl Git<'_> {
    fn command(&self, overrides: &[String], args: &[&str]) -> Option<(i32, String)> {
        let mut cmd = Command::new(self.bin);
        cmd.args(HARDEN)
            .args(overrides)
            .args(args)
            .current_dir(self.cwd)
            .env("GIT_OPTIONAL_LOCKS", "0")
            .env("GIT_NO_LAZY_FETCH", "1")
            .env("GIT_ALLOW_PROTOCOL", "")
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("LC_ALL", "C");
        let result = process::run(cmd, None, self.stop, self.deadline)?;
        Some((result.status?, result.stdout))
    }

    pub fn branch(&self) -> Option<Value> {
        let (code, name) = self.command(&[], &["symbolic-ref", "HEAD"])?;
        if code == 0 && !name.trim_end().is_empty() {
            return Some(json!(name.trim_end().strip_prefix("refs/heads/")));
        }
        let colocated = self
            .cwd
            .ancestors()
            .find(|p| p.join(".git").exists())
            .is_some_and(|p| p.join(".jj").is_dir());
        if !colocated {
            let (code, sha) = self.command(&[], &["rev-parse", "--short", "HEAD"])?;
            if code == 0 {
                return Some(json!({"detached":format!("({})",sha.trim_end())}));
            }
        }
        Some(Value::Null)
    }

    fn diff(&self, revisions: &[&str]) -> Option<(u64, u64)> {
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
        args.extend_from_slice(revisions);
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

    fn committed(&self) -> Option<Value> {
        let lookup = |args: &[&str]| {
            self.command(&[], args)
                .map(|(code, out)| (code == 0).then(|| out.trim().to_owned()))
        };
        let verify = |name: &str| lookup(&["rev-parse", "--verify", "--quiet", name]);
        if verify("HEAD")?.is_none() {
            return Some(Value::Null);
        }
        let head = lookup(&["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"])?;
        for name in head.as_deref().into_iter().chain([
            "refs/remotes/origin/main",
            "refs/remotes/origin/master",
            "refs/heads/main",
            "refs/heads/master",
        ]) {
            if !name.starts_with("refs/") || verify(name)?.is_none() {
                continue;
            }
            let Some(base) = lookup(&["merge-base", "HEAD", name])? else {
                return Some(Value::Null);
            };
            if base.is_empty() || !base.bytes().all(|b| b.is_ascii_hexdigit()) {
                return None;
            }
            let (a, d) = self.diff(&[&base, "HEAD"])?;
            return Some(json!({"additions":a,"deletions":d}));
        }
        Some(Value::Null)
    }

    pub fn changes(&self) -> Option<(u64, u64)> {
        let (a, b) = self.diff(&[])?;
        let (c, d) = self.diff(&["--cached"])?;
        Some((a.checked_add(c)?, b.checked_add(d)?))
    }
}

// A relative search component before the executable lets a repository choose it.
fn bare_program(name: &str) -> bool {
    let Some(path) = std::env::var_os("PATH") else {
        return false;
    };
    let resolved = process::executable(name);
    for entry in std::env::split_paths(&path) {
        if !entry.is_absolute() {
            return false;
        }
        if resolved.as_deref().and_then(Path::parent) == Some(entry.as_path()) {
            return true;
        }
    }
    true
}

fn trusted_crypt(key: &str, value: &str) -> bool {
    if !matches!(key, "clean" | "smudge")
        || value
            .chars()
            .any(|c| r#"%\$`;&|<>()*?[]{}~#"#.contains(c) || c.is_control() || c == '�')
    {
        return false;
    }
    let value = if let Some((command, name)) = value.rsplit_once(" --key-name=") {
        if name.is_empty()
            || !name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        {
            return false;
        }
        command
    } else {
        value
    };
    let Some((program, action)) = value.rsplit_once(' ') else {
        return false;
    };
    if action != key {
        return false;
    }
    let program = if let Some(path) = program.strip_prefix('"').and_then(|p| p.strip_suffix('"')) {
        if path.contains('"') {
            return false;
        }
        path
    } else {
        if program.contains(['"', '\'']) || program.contains(char::is_whitespace) {
            return false;
        }
        program
    };
    if program == "git-crypt" {
        return bare_program(program);
    }
    // Compare exactly with the installed tool. Never resolve a path from repo config.
    process::executable("git-crypt").is_some_and(|p| {
        p.to_str() == Some(program)
            || p.canonicalize().ok().as_deref().and_then(Path::to_str) == Some(program)
    })
}

fn filter_overrides(output: &str) -> Option<Vec<String>> {
    let mut names = BTreeSet::new();
    let mut lfs = BTreeSet::new();
    let mut fields = output.strip_suffix('\0')?.split('\0');
    while let Some(scope) = fields.next() {
        let entry = fields.next()?;
        if !matches!(scope, "local" | "worktree") {
            continue;
        }
        let (key, command) = entry.split_once('\n').unwrap_or((entry, ""));
        if key.starts_with("lfs.extension.")
            && matches!(key.rsplit('.').next(), Some("clean" | "smudge" | "process"))
        {
            names.insert("lfs");
        } else if let Some(filter) = key.strip_prefix("filter.") {
            let Some((name, field)) = filter.rsplit_once('.') else {
                continue;
            };
            if !matches!(field, "process" | "clean" | "smudge") {
                continue;
            }
            if name.contains(['=', '\n', '\u{fffd}']) {
                return None;
            }
            if matches!(
                (field, command),
                ("clean", "git-lfs clean -- %f")
                    | ("smudge", "git-lfs smudge -- %f")
                    | ("process", "git-lfs filter-process")
            ) && bare_program("git-lfs")
            {
                lfs.insert(name);
            } else if !trusted_crypt(field, command) {
                names.insert(name);
            }
        }
    }
    if names.contains("lfs") {
        names.extend(lfs);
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

use serde_json::{Value, json};
#[derive(Clone, Copy, Debug)]
pub enum Query {
    Branch,
    Changes,
    Committed,
}

pub fn lookup(cwd: &Path, query: Query, stop: &AtomicBool, deadline: Instant) -> Option<Value> {
    let redirected = ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR"]
        .iter()
        .any(|k| std::env::var_os(k).is_some());
    if !redirected
        && let Ok(dir) = cwd.canonicalize()
        && !dir.ancestors().any(|dir| {
            [".git", "HEAD"]
                .iter()
                .any(|m| dir.join(m).symlink_metadata().is_ok())
        })
    {
        return Some(Value::Null);
    }
    let bin = process::executable("git")?;
    let git = Git {
        bin: &bin,
        cwd,
        stop,
        deadline,
    };
    match query {
        Query::Branch => git.branch(),
        Query::Changes => git
            .changes()
            .map(|(a, d)| json!({"additions":a,"deletions":d})),
        Query::Committed => git.committed(),
    }
}

pub fn pull_request(
    cwd: &Path,
    branch: &str,
    stop: &AtomicBool,
    deadline: Instant,
) -> Option<Value> {
    let mut cmd = Command::new(process::executable("gh")?);
    cmd.args(["pr", "view", "--json", "number,state", "--", branch])
        .current_dir(cwd)
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_ALLOW_PROTOCOL", "")
        .env("GIT_NO_LAZY_FETCH", "1");
    let base = std::env::var("GIT_CONFIG_COUNT")
        .ok()
        .and_then(|s| s.parse::<u32>().ok())
        .unwrap_or(0);
    for (i, pair) in HARDEN.as_chunks::<2>().0.iter().enumerate() {
        let (key, value) = pair[1].split_once('=')?;
        let index = base.checked_add(i as u32)?;
        cmd.env(format!("GIT_CONFIG_KEY_{index}"), key)
            .env(format!("GIT_CONFIG_VALUE_{index}"), value);
    }
    cmd.env(
        "GIT_CONFIG_COUNT",
        base.checked_add((HARDEN.len() / 2) as u32)?.to_string(),
    );
    let answer = process::run(cmd, None, stop, deadline)?;
    match answer.status? {
        1 if answer.stderr.contains("no pull requests found") => Some(Value::Null),
        0 => {
            let pr: Value = serde_json::from_str(&answer.stdout).ok()?;
            Some(if pr["state"] == "OPEN" && pr["number"].is_number() {
                pr["number"].clone()
            } else {
                Value::Null
            })
        }
        _ => None,
    }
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

#[test]
fn reject_local_filter_arguments_and_unsafe_extensions() {
    for bad in [
        "git-crypt clean; touch /tmp/no",
        "git-crypt clean --key-file=key",
        "git-crypt smudge",
        "git-crypt clean --key-name=../a",
        "./git-crypt clean",
    ] {
        assert!(!trusted_crypt("clean", bad));
    }
    let drivers = "local\0filter.lfs.clean\ngit-lfs clean -- %f\0local\0filter.lfs.process\ngit-lfs filter-process\0";
    if bare_program("git-lfs") {
        assert!(filter_overrides(drivers).unwrap().is_empty());
    }
    let ext = format!("{drivers}local\0lfs.extension.something.clean\nhelper\0");
    assert!(
        filter_overrides(&ext)
            .unwrap()
            .contains(&"filter.lfs.clean=".to_owned())
    );
}
