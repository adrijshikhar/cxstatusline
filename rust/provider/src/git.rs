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
        Query::Branch => git.branch().map(Value::String),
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
