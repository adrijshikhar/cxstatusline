use crate::background::{Background, Fact, Query};
use serde_json::{Value, json};
use std::{
    collections::VecDeque,
    hash::{DefaultHasher, Hash, Hasher},
    path::Path,
};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};

#[derive(Default)]
pub(crate) struct Live {
    git: Background,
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
        let cwd = thread["workspace"]["cwd"].as_str().map(Path::new);
        let mut hash = DefaultHasher::new();
        snapshot.hash(&mut hash);
        let revision = hash.finish();
        let id = thread["id"].as_str().unwrap_or("unknown");
        let mut facts = json!({"local":{"startedAt":self.started(id,now)},"git":{}});
        let kinds = settings["lines"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|row| row.as_array().unwrap())
            .filter_map(|widget| widget["type"].as_str());
        if kinds.clone().any(|k| k == "git-branch") {
            match self.git.get(cwd, Query::Branch, revision) {
                Some(Fact::Branch(name)) => facts["git"]["branch"] = Value::String(name),
                Some(Fact::Outside) => facts["git"]["branch"] = Value::Null,
                _ => {}
            }
        }
        if kinds.clone().any(|k| k == "git-changes") {
            match self.git.get(cwd, Query::Changes, revision) {
                Some(Fact::Changes(a, d)) => {
                    facts["git"]["changes"] = json!({"additions":a,"deletions":d})
                }
                Some(Fact::Outside) => facts["git"]["changes"] = Value::Null,
                _ => {}
            }
        }
        facts
    }
}
