//! Input boundaries and state for the native provider.
#![forbid(unsafe_code)]

mod background;
pub mod cli;
mod facts;
mod git;
pub mod layout;
pub mod management;
mod memory;
mod process;
pub mod provider;
pub mod render;
pub mod settings;
pub mod snapshot;
mod text;
pub mod tree;
pub mod widgets;
mod width;

use serde_json::Value;
use std::collections::{HashSet, VecDeque};
use std::io::{self, Write};
use std::panic::{AssertUnwindSafe, catch_unwind};

// Empty or relative XDG paths resolve against the project being inspected.
// Never let that directory supply settings, command caches, or install paths.
pub(crate) fn absolute_env(name: &str) -> Option<std::path::PathBuf> {
    std::env::var_os(name)
        .map(std::path::PathBuf::from)
        .filter(|p| p.is_absolute())
}

pub(crate) fn home() -> Option<std::path::PathBuf> {
    let path = absolute_env("HOME");
    #[cfg(windows)]
    let path = path.or_else(|| absolute_env("USERPROFILE"));
    path
}

const HISTORY: usize = 50;
const FAILED: &str = "cxstatusline: footer failed, run cxstatusline doctor";

#[derive(Default)]
pub struct Footer {
    settings: settings::Settings,
    facts: facts::Live,
    renderer: render::Renderer,
    trees: VecDeque<(String, String)>,
    reported: HashSet<String>,
}

impl Footer {
    /// The resource carries the tree as nested JSON text.
    pub fn render(&mut self, snapshot: &Value) -> String {
        let id = snapshot["thread"]["id"]
            .as_str()
            .filter(|id| *id != "unknown");
        if home().is_none() {
            return self.resolve(id,Err("cxstatusline provider: footer failed: HOME is not set; cannot resolve cxstatusline paths"));
        }
        let result = catch_unwind(AssertUnwindSafe(|| {
            let settings = self.settings.read();
            let now = time::OffsetDateTime::now_utc();
            let facts = self.facts.read(settings, snapshot, now);
            self.renderer
                .draw(settings, snapshot, &facts, now)
                .to_string()
        }))
        .map_err(|_| "footer rendering failed");
        self.resolve(id, result)
    }

    fn resolve(&mut self, id: Option<&str>, result: Result<String, &str>) -> String {
        match result {
            Ok(tree) => {
                if let Some(id) = id {
                    self.trees.retain(|(key, _)| key != id);
                    self.trees.push_back((id.to_owned(), tree.clone()));
                    if self.trees.len() > HISTORY {
                        self.trees.pop_front();
                    }
                }
                tree
            }
            Err(message) => {
                if self.reported.len() < HISTORY && self.reported.insert(message.to_owned()) {
                    let _ = writeln!(io::stderr(), "{message}");
                }
                self.trees
                    .iter()
                    .find(|(key, _)| Some(key.as_str()) == id)
                    .map(|(_, tree)| tree.clone())
                    .unwrap_or_else(|| Value::from(FAILED).to_string())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recover_only_within_a_known_thread_and_only_after_a_good_render() {
        let mut f = Footer::default();
        let fallback = Value::from(FAILED).to_string();
        assert_eq!(f.resolve(Some("a"), Err("one")), fallback);
        f.resolve(Some("a"), Ok("first".into()));
        assert_eq!(f.resolve(Some("b"), Err("one")), fallback);
        f.resolve(None, Ok("anonymous".into()));
        assert_eq!(f.resolve(None, Err("one")), fallback);
        assert_eq!(f.resolve(Some("a"), Err("one")), "first");
        f.resolve(Some("a"), Ok("second".into()));
        assert_eq!(f.resolve(Some("a"), Err("one")), "second");
        assert_eq!(f.reported.len(), 1);
    }

    #[test]
    fn evict_least_recently_rendered_and_bound_reports() {
        let mut f = Footer::default();
        for i in 0..50 {
            f.resolve(Some(&i.to_string()), Ok(i.to_string()));
        }
        f.resolve(Some("0"), Ok("redrawn".into()));
        f.resolve(Some("50"), Ok("new".into()));
        assert_eq!(f.resolve(Some("0"), Err("oops")), "redrawn");
        assert!(f.resolve(Some("1"), Err("oops")).contains(FAILED));
        assert_eq!(f.trees.len(), 50);
        for i in 0..49 {
            f.reported.insert(i.to_string());
        }
        f.resolve(None, Err("overflow"));
        assert_eq!(f.reported.len(), 50);
        assert!(!f.reported.contains("overflow"));
    }
}
