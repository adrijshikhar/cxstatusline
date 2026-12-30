use serde_json::Value;
use std::{env, fs, path::PathBuf, time::SystemTime};

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Widget {
    Model,
    Window,
    Branch,
    Changes,
}

pub struct Settings {
    file: Option<PathBuf>,
    stamp: Option<(SystemTime, u64, u64)>,
    widgets: Vec<Widget>,
}

impl Settings {
    pub fn new() -> Self {
        let config = env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .or_else(|| env::var_os("HOME").map(|p| PathBuf::from(p).join(".config")));
        Self {
            file: config.map(|p| p.join("cxstatusline/settings.json")),
            stamp: None,
            widgets: vec![Widget::Model],
        }
    }

    pub fn read(&mut self) -> &[Widget] {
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
                if let Ok(text) = fs::read_to_string(file) {
                    if let Some(widgets) = parse(&text) {
                        self.widgets = widgets;
                    }
                } else {
                    self.stamp = None;
                    return &self.widgets;
                }
            }
            self.stamp = stamp;
        }
        &self.widgets
    }
}

// Only the prototype's single row. Ignore partial edits or unsupported layouts.
fn parse(text: &str) -> Option<Vec<Widget>> {
    let value: Value = serde_json::from_str(text).ok()?;
    if value["version"] != 3 {
        return None;
    }
    let [line] = value["lines"].as_array()?.as_slice() else {
        return None;
    };
    let items = line.as_array()?;
    if !(1..=4).contains(&items.len()) {
        return None;
    }
    items
        .iter()
        .map(|item| match item["type"].as_str()? {
            "model" => Some(Widget::Model),
            "context-window" => Some(Widget::Window),
            "git-branch" => Some(Widget::Branch),
            "git-changes" => Some(Widget::Changes),
            _ => None,
        })
        .collect()
}

#[test]
fn partial_edit_preserves_the_last_good_layout_until_replaced() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("settings.json");
    let mut settings = Settings {
        file: Some(file.clone()),
        ..Settings::new()
    };
    fs::write(&file,r#"{"version":3,"lines":[[{"type":"model"},{"type":"context-window"},{"type":"git-branch"},{"type":"git-changes"}]]}"#).unwrap();
    let four = [
        Widget::Model,
        Widget::Window,
        Widget::Branch,
        Widget::Changes,
    ];
    assert_eq!(settings.read(), four);
    fs::write(&file, "{").unwrap();
    assert_eq!(settings.read(), four);
    assert_eq!(fs::read_to_string(&file).unwrap(), "{");
    fs::remove_file(&file).unwrap();
    assert_eq!(settings.read(), four);
    fs::write(&file, r#"{"version":3,"lines":[[{"type":"model"}]]}"#).unwrap();
    assert_eq!(settings.read(), [Widget::Model]);
}
