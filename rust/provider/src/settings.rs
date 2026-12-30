//! Read-only settings. An incomplete save must not replace a working layout.
use serde_json::{Value, json};
use std::{env, fs, path::PathBuf, time::SystemTime};

mod schema;
pub use schema::parse;

pub(crate) struct Settings {
    file: Option<PathBuf>,
    stamp: Option<(SystemTime, u64, u64)>,
    value: Value,
}

impl Default for Settings {
    fn default() -> Self {
        let config = env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .or_else(|| env::var_os("HOME").map(|p| PathBuf::from(p).join(".config")));
        Self {
            file: config.map(|p| p.join("cxstatusline/settings.json")),
            stamp: None,
            value: parse("{}").expect("valid bundled settings"),
        }
    }
}

impl Settings {
    pub(crate) fn read(&mut self) -> &Value {
        if let Some(file) = &self.file {
            let stamp = fs::metadata(file)
                .ok()
                .filter(|m| m.is_file())
                .and_then(|m| {
                    #[cfg(unix)]
                    let ino = std::os::unix::fs::MetadataExt::ino(&m);
                    #[cfg(not(unix))]
                    let ino = 0;
                    Some((m.modified().ok()?, m.len(), ino))
                });
            if stamp.is_some() && stamp != self.stamp {
                let Ok(text) = fs::read_to_string(file) else {
                    self.stamp = None;
                    return &self.value;
                };
                if let Some(value) = parse(&text) {
                    self.value = value;
                }
            }
            self.stamp = stamp;
        }
        &self.value
    }
}

// Only model and the four-widget prototype have renderers so far.
pub(crate) fn prototype_line(settings: &Value) -> &[Value] {
    static MODEL: std::sync::LazyLock<Value> =
        std::sync::LazyLock::new(|| json!({"id":"model","type":"model"}));
    let lines = settings["lines"].as_array().unwrap();
    if let [row] = lines.as_slice()
        && let Some(items) = row.as_array()
        && items.iter().all(|item| {
            matches!(
                item["type"].as_str(),
                Some("model" | "context-window" | "git-branch" | "git-changes")
            )
        })
    {
        items
    } else {
        std::slice::from_ref(&MODEL)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn partial_edit_preserves_the_last_good_layout_until_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("settings.json");
        let mut settings = Settings {
            file: Some(file.clone()),
            ..Settings::default()
        };
        assert_eq!(settings.read()["lines"].as_array().unwrap().len(), 3);
        assert!(!file.exists());
        let four = json!([[{"id":"0","type":"model"},{"id":"1","type":"context-window"},{"id":"2","type":"git-branch"},{"id":"3","type":"git-changes"}]]);
        fs::write(&file, json!({"version":3,"lines":four}).to_string()).unwrap();
        assert_eq!(settings.read()["lines"], four);
        for broken in ["{", r#"{"version":4}"#, r#"{"lines":[[{"type":"model"}]]}"#] {
            fs::write(&file, broken).unwrap();
            assert_eq!(settings.read()["lines"], four);
            assert_eq!(fs::read_to_string(&file).unwrap(), broken);
        }
        fs::remove_file(&file).unwrap();
        assert_eq!(settings.read()["lines"], four);
        fs::write(
            &file,
            r#"{"version":3,"lines":[[{"id":"0","type":"model"}]]}"#,
        )
        .unwrap();
        assert_eq!(settings.read()["lines"][0].as_array().unwrap().len(), 1);
    }

    #[test]
    fn migrates_only_legacy_metadata() {
        let meta = json!({"hide":"zero, z, a,zero","hideNoGit":"true","hideWhenEmpty":"true","label":"hello"});
        let mut raw = json!({"lines":[[{"id":"0","type":"model","metadata":meta,"hide":true}]]});
        for version in [None, Some(2), Some(3)] {
            if let Some(n) = version {
                raw["version"] = json!(n);
            }
            let normalized = parse(&raw.to_string()).unwrap();
            let widget = &normalized["lines"][0][0];
            assert_eq!(normalized["version"], 3);
            assert!(widget.get("hide").is_none());
            if version == Some(3) {
                assert_eq!(widget["metadata"], meta);
            } else {
                assert_eq!(
                    widget["metadata"],
                    json!({"hide":"no-git,zero,a,z","label":"hello"})
                );
            }
        }
    }
}
