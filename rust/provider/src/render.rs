use crate::{
    background::{Background, Fact, Query},
    settings::Widget,
    text::append_plain,
};
use serde_json::{Value, json};
use std::{
    hash::{DefaultHasher, Hash, Hasher},
    path::Path,
};
use unicode_segmentation::UnicodeSegmentation;

const TEXT_BYTES: usize = 16_384;

fn tokens(size: f64) -> String {
    if size >= 999_950.0 {
        format!("{:.1}M", size / 1_000_000.0)
    } else if size >= 1_000.0 {
        format!("{:.1}k", size / 1_000.0)
    } else {
        size.to_string()
    }
}

fn run(text: String, color: Option<&str>) -> Value {
    let mut props = json!({"preserveWhitespace":true});
    if let Some(color) = color {
        props["color"] = json!(color);
    }
    json!({"type":"text","props":props,"children":[text]})
}

pub fn tree(snapshot: &Value, widgets: &[Widget], facts: &mut Background) -> Value {
    let thread = &snapshot["thread"];
    let cwd = thread["workspace"]["cwd"].as_str().map(Path::new);
    let mut hash = DefaultHasher::new();
    snapshot.hash(&mut hash);
    let revision = hash.finish();
    let mut labels = vec![];
    for widget in widgets {
        let (text, color) = match widget {
            Widget::Model => {
                let model = &thread["model"];
                let Some(name) = model["display_name"]
                    .as_str()
                    .or_else(|| model["id"].as_str())
                    .filter(|name| !name.is_empty())
                else {
                    continue;
                };
                let short = name.split_once(" (").map_or(name, |(prefix, _)| prefix);
                let mut label = String::from("Model: ");
                append_plain(&mut label, short);
                (label, "#008787")
            }
            Widget::Window => {
                let size = thread["usage"]["context"]["context_window_size"]
                    .as_f64()
                    .filter(|v| *v > 0.0)
                    .unwrap_or(200_000.0);
                (format!("Win: {}", tokens(size)), "#5f5f5f")
            }
            Widget::Branch => {
                let mut label = String::from("⎇ ");
                match facts.get(cwd, Query::Branch, revision) {
                    Some(Fact::Branch(branch)) => append_plain(&mut label, &branch),
                    Some(Fact::Outside) => label.push_str("no git"),
                    _ => continue,
                }
                (label, "#875f87")
            }
            Widget::Changes => {
                let count = match facts.get(cwd, Query::Changes, revision) {
                    Some(Fact::Changes(a, d)) => format!("(+{a},-{d})"),
                    Some(Fact::Outside) => "(no git)".to_owned(),
                    _ => continue,
                };
                (count, "#d7af00")
            }
        };
        labels.push((text, Some(color)));
    }
    if labels.is_empty() {
        labels.push(("codex".into(), None));
    }
    let runs = if labels.iter().map(|(s, _)| s.len()).sum::<usize>() > TEXT_BYTES {
        let mut plain: String = labels.into_iter().map(|(s, _)| s).collect();
        let end = plain
            .grapheme_indices(true)
            .take_while(|(i, _)| *i <= TEXT_BYTES - '…'.len_utf8())
            .last()
            .map_or(0, |(i, _)| i);
        plain.truncate(end);
        plain.push('…');
        vec![run(plain, None)]
    } else {
        labels.into_iter().map(|(s, c)| run(s, c)).collect()
    };
    let block = json!({"type": "text", "props": {"maxLines": 1}, "children": runs});
    let row = json!({"type": "row", "props": {"gap": 0}, "children": [block]});
    json!({"type": "col", "props": {"gap": 0}, "children": [row]})
}
