use crate::{
    background::Background,
    git::{self, Query},
    memory, process, snapshot, width,
};
use serde_json::{Value, json};
use std::{collections::HashMap, process::Command, time::Duration};
use std::{
    collections::VecDeque,
    hash::{DefaultHasher, Hash, Hasher},
    path::Path,
};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};

#[derive(Default)]
pub(crate) struct Live {
    bg: Background,
    first_seen: VecDeque<(String, String)>,
}

impl Live {
    fn started(&mut self, id: &str, now: OffsetDateTime) -> String {
        let entry = self
            .first_seen
            .iter()
            .position(|(k, _)| k == id)
            .and_then(|i| self.first_seen.remove(i))
            .unwrap_or_else(|| (id.to_owned(), now.format(&Rfc3339).unwrap_or_default()));
        let started = entry.1.clone();
        self.first_seen.push_back(entry);
        if self.first_seen.len() > 200 {
            self.first_seen.pop_front();
        }
        started
    }

    pub fn read(&mut self, settings: &Value, snapshot: &Value, now: OffsetDateTime) -> Value {
        let thread = &snapshot["thread"];
        let cwd = thread["workspace"]["cwd"]
            .as_str()
            .map(Path::new)
            .filter(|p| p.is_absolute());
        let id = thread["id"].as_str().unwrap_or("unknown");
        let mut facts = json!({"local":{"startedAt":self.started(id,now)},"git":{},"commands":{}});
        let items = settings["lines"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|row| row.as_array().unwrap());
        let needs = |name: &str| items.clone().any(|item| item["type"] == name);
        let commands = needs("custom-command");
        if needs("free-memory") {
            facts["memory"] = memory::read(&mut self.bg).unwrap_or_default();
        }
        if needs("terminal-width") || settings["flexMode"] != "full" {
            facts["width"] = json!(width::read(&mut self.bg, cwd));
        }
        let Some(cwd) = cwd else {
            facts["git"] = json!({"branch":null,"changes":null});
            return facts;
        };
        if (needs("git-root-dir") || commands)
            && let Some(root) = cwd.ancestors().find(|p| p.join(".git").exists())
        {
            facts["local"]["projectRoot"] = json!(root);
        }
        let mut hash = DefaultHasher::new();
        snapshot.hash(&mut hash);
        let revision = hash.finish();
        let mut query = |kind: Query| {
            let folder = cwd.to_owned();
            self.bg.get(
                format!("{kind:?}:{}", cwd.display()),
                Duration::from_secs(5),
                revision,
                move |stop, deadline| git::lookup(&folder, kind, stop, deadline),
            )
        };
        if needs("git-changes")
            && let Some(changes) = query(Query::Changes)
        {
            facts["git"]["changes"] = changes;
        }
        if commands && let Some(changes) = query(Query::Committed) {
            facts["local"]["changes"] = changes;
        }
        if (commands || needs("git-branch") || needs("git-review"))
            && let Some(branch) = query(Query::Branch)
        {
            if (commands || needs("git-review"))
                && let Some(name) = branch.as_str()
            {
                facts["local"]["branch"] = branch.clone();
                let name = name.to_owned();
                let folder = cwd.to_owned();
                if let Some(pr) = self.bg.sample(
                    json!(["pr", cwd, name]).to_string(),
                    Duration::from_secs(60),
                    move |stop, deadline| git::pull_request(&folder, &name, stop, deadline),
                ) {
                    facts["local"]["pr"] = pr;
                }
            }
            facts["git"]["branch"] = branch;
        }
        if commands {
            facts["local"]["hostname"] = json!(sysinfo::System::host_name().ok());
            let mut payload = snapshot::payload(snapshot, &facts["local"]);
            if facts["width"].is_number() {
                payload["terminal_width"] = facts["width"].clone();
            }
            let input = payload.to_string();
            let mut answers = HashMap::new();
            for item in items.filter(|item| item["type"] == "custom-command") {
                let Some(cmd) = item["commandPath"].as_str().filter(|s| !s.is_empty()) else {
                    continue;
                };
                let Some(widget) = item["id"].as_str() else {
                    continue;
                };
                let answer = answers.entry(cmd).or_insert_with(|| {
                    let refresh = item["refreshMs"]
                        .as_u64()
                        .map(|ms| ms.clamp(1000, 86_400_000));
                    let ttl = Duration::from_millis(refresh.unwrap_or(60_000));
                    let folder = cwd.to_owned();
                    let script = cmd.to_owned();
                    let input = input.clone();
                    let key = json!(["command", id, cwd, cmd]).to_string();
                    let tag = if refresh.is_none() { revision } else { 0 };
                    self.bg
                        .get(key, ttl, tag, move |stop, deadline| {
                            let mut cmd = shell(&script);
                            cmd.current_dir(folder);
                            let result = process::execute(cmd, Some(input), stop, deadline);
                            Some(match result {
                                Ok(answer) => json!({
                                    "status":answer.status,
                                    "signal":answer.signal,
                                    "stdout":answer.stdout
                                }),
                                Err(code) => json!({"errorCode":code}),
                            })
                        })
                        .unwrap_or_default()
                });
                facts["commands"][widget] = answer.clone();
            }
        }
        facts
    }
}

pub(crate) fn shell(script: &str) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = Command::new("cmd.exe");
        cmd.args(["/d", "/s", "/c"])
            .raw_arg(format!("\"{script}\""));
        cmd
    }
    #[cfg(not(windows))]
    {
        let mut cmd = Command::new("/bin/sh");
        cmd.arg("-c").arg(script);
        cmd
    }
}
