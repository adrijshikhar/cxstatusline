use crate::{facts::shell, process::execute};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::{self, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::atomic::AtomicBool,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

const REFRESH: Duration = Duration::from_secs(10);
const SKEW: u64 = 60_000;
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
fn folder() -> Option<PathBuf> {
    let home = super::home().ok()?;
    Some(
        crate::absolute_env("XDG_CACHE_HOME")
            .unwrap_or_else(|| home.join(".cache"))
            .join("cxstatusline/commands"),
    )
}
fn key(command: &str, cwd: &str) -> String {
    format!("{:x}", Sha256::digest(format!("{command}\0{cwd}")))[..16].to_owned()
}

fn load(path: &Path, now: u64) -> Option<Value> {
    let doc: Value = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
    let valid_time = |v: &Value| v.as_u64().is_some_and(|ts| ts <= now + SKEW);
    let result = doc.get("result")?;
    let produced = doc.get("producedAt")?;
    if doc["version"] != 1
        || !doc["command"].is_string()
        || !doc["cwd"].is_string()
        || !doc["input"].is_string()
        || !valid_time(&doc["requestedAt"])
        || !(produced.is_null() || valid_time(produced))
        || !(doc["failedAt"].is_null() || doc["failedAt"].is_number())
    {
        return None;
    }
    if !result.is_null()
        && (!result["stdout"].is_string()
            || !(result.get("signal")?.is_null() || result["signal"].is_string())
            || !(result.get("status")?.is_null() || result["status"].is_number()))
    {
        return None;
    }
    Some(doc)
}

fn save(path: &Path, data: &Value) -> io::Result<()> {
    let parent = path.parent().unwrap();
    if parent.is_symlink() {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    let mut dir = fs::DirBuilder::new();
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut dir, 0o700);
    dir.recursive(true).create(parent)?;
    let mut tmp = tempfile::Builder::new()
        .suffix(".tmp")
        .tempfile_in(parent)?;
    write!(tmp, "{data:#}")?;
    tmp.persist(path)?;
    Ok(())
}

fn run(command: &str, cwd: &str, input: &str, timeout: Duration) -> Value {
    let mut cmd = shell(command);
    if !cwd.is_empty() {
        cmd.current_dir(cwd);
    }
    match execute(
        cmd,
        Some(input.to_owned()),
        &AtomicBool::new(false),
        Instant::now() + timeout,
    ) {
        Ok(out) => {
            json!({"stdout":out.stdout,"status":out.status,"signal":out.signal,"timedOut":false})
        }
        Err(code) => {
            json!({"stdout":"","status":null,"signal":null,"errorCode":code,"timedOut":code=="ETIMEDOUT"})
        }
    }
}

pub(super) fn refresh(name: &str) -> i32 {
    if name.len() != 16
        || !name
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
    {
        return 2;
    }
    let Some(dir) = folder() else { return 1 };
    if dir.is_symlink() {
        return 1;
    }
    let path = dir.join(format!("{name}.json"));
    let Some(mut doc) = load(&path, now()) else {
        return 0;
    };
    let cmd = doc["command"].as_str().unwrap();
    let cwd = doc["cwd"].as_str().unwrap();
    if key(cmd, cwd) != name {
        return 2;
    }
    doc["result"] = run(cmd, cwd, doc["input"].as_str().unwrap(), REFRESH);
    doc["producedAt"] = now().into();
    doc["failedAt"] = Value::Null;
    if save(&path, &doc).is_err() {
        return 1;
    }
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if (name.ends_with(".json") || name.starts_with('.') && name.ends_with(".tmp"))
            && entry
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|m| m.elapsed().ok())
                .is_some_and(|age| age > Duration::from_secs(7 * 86_400))
        {
            let _ = fs::remove_file(entry.path());
        }
    }
    0
}

fn schedule(key: &str) {
    if let Ok(exe) = env::current_exe() {
        let mut cmd = Command::new(exe);
        #[cfg(unix)]
        std::os::unix::process::CommandExt::process_group(&mut cmd, 0);
        #[cfg(windows)]
        std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x08000000);
        let _ = cmd
            .args(["--internal-refresh-command", key])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
    }
}
fn refresh_due(doc: &Value, time: u64, refresh: u64) -> Option<bool> {
    let requested = doc["requestedAt"].as_u64()?;
    let produced = doc["producedAt"].as_u64();
    let in_flight =
        produced.is_none_or(|t| requested > t) && time.saturating_sub(requested) <= SKEW;
    Some(
        !in_flight
            && (doc["result"].is_null()
                || time.saturating_sub(produced.unwrap_or_default()) > refresh),
    )
}

fn cached(command: &str, cwd: &str, input: &str, refresh: u64) -> Option<Value> {
    let name = key(command, cwd);
    let dir = folder()?;
    if dir.is_symlink() {
        return None;
    }
    let path = dir.join(format!("{name}.json"));
    let time = now();
    let Some(mut doc) = load(&path, time) else {
        save(&path,&json!({"version":1,"command":command,"cwd":cwd,"input":input,"requestedAt":time,"result":null,"producedAt":null,"failedAt":null})).ok()?;
        schedule(&name);
        return Some(Value::Null);
    };
    if refresh_due(&doc, time, refresh)? {
        doc["requestedAt"] = time.into();
        doc["input"] = input.into();
        if doc["result"].is_null() {
            doc["failedAt"] = time.into();
        }
        save(&path, &doc).ok()?;
        schedule(&name);
    }
    Some(if doc["result"].is_null() && !doc["failedAt"].is_null() {
        json!({"errorCode":"EIO"})
    } else {
        doc["result"].take()
    })
}

pub(super) fn answers(settings: &Value, cwd: &str, input: &str) -> Value {
    let mut budget = Duration::from_millis(600);
    let mut results = json!({});
    for item in crate::widgets::commands(settings) {
        let cmd = item.command;
        let id = item.key();
        if results.get(&id).is_some() {
            continue;
        }
        if let Some(answer) = item.refresh_ms.and_then(|ms| cached(cmd, cwd, input, ms)) {
            results[id] = answer;
        } else if budget.is_zero() {
            results[id] = json!({"errorCode":"BUDGET"});
        } else {
            let timeout = Duration::from_millis(item.timeout_ms.unwrap_or(300)).min(budget);
            let start = Instant::now();
            results[id] = run(cmd, cwd, input, timeout);
            budget = budget.saturating_sub(start.elapsed().min(timeout));
        }
    }
    results
}

#[test]
fn integral_command_options_have_one_cache_policy() {
    for (refresh, timeout) in [("60000", "120"), ("60000.0", "120.0"), ("6e4", "1.2e2")] {
        let source = r#"{"lines":[[{"id":"a","type":"custom-command","commandPath":"echo ok","refreshMs":TTL,"timeout":LIMIT}]]}"#
            .replace("TTL",refresh).replace("LIMIT",timeout);
        let settings = crate::settings::parse(&source).unwrap();
        let command = crate::widgets::commands(&settings).next().unwrap();
        assert_eq!(command.timeout_ms, Some(120));
        let mut doc = json!({"requestedAt":1000,"producedAt":1000,"result":{"stdout":"ok"}});
        let mut launches = 0;
        for time in [1000, 2000, 61000, 61001, 62000] {
            if refresh_due(&doc, time, command.refresh_ms.unwrap()).unwrap() {
                launches += 1;
                doc["requestedAt"] = time.into();
            }
        }
        assert_eq!(launches, 1);
    }
}
