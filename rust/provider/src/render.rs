use crate::{
    background::{Background, Fact, Query},
    snapshot,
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

pub fn tree(snapshot: &Value, widgets: &[Value], facts: &mut Background) -> Value {
    let payload = snapshot::payload(snapshot, &Value::Null);
    let cwd = payload["session"]["cwd"].as_str().map(Path::new);
    let mut hash = DefaultHasher::new();
    snapshot.hash(&mut hash);
    let revision = hash.finish();
    let mut labels = vec![];
    for widget in widgets {
        let (text, color) = match widget["type"].as_str().unwrap_or_default() {
            "model" => {
                let Some(name) = payload["model"]["name"]
                    .as_str()
                    .filter(|name| !name.is_empty())
                else {
                    continue;
                };
                let short = name.split_once(" (").map_or(name, |(prefix, _)| prefix);
                let mut label = String::from("Model: ");
                append_plain(&mut label, short);
                (label, "#008787")
            }
            "context-window" => {
                let size = payload["usage"]["context_window"]
                    .as_f64()
                    .filter(|v| *v > 0.0)
                    .unwrap_or(200_000.0);
                (format!("Win: {}", tokens(size)), "#5f5f5f")
            }
            "git-branch" => {
                let mut label = String::from("⎇ ");
                match facts.get(cwd, Query::Branch, revision) {
                    Some(Fact::Branch(branch)) => append_plain(&mut label, &branch),
                    Some(Fact::Outside) => label.push_str("no git"),
                    _ => continue,
                }
                (label, "#875f87")
            }
            "git-changes" => {
                let count = match facts.get(cwd, Query::Changes, revision) {
                    Some(Fact::Changes(a, d)) => format!("(+{a},-{d})"),
                    Some(Fact::Outside) => "(no git)".to_owned(),
                    _ => continue,
                };
                (count, "#d7af00")
            }
            _ => continue,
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
    column(runs)
}

pub(crate) fn plain_tree(text: &str) -> Value {
    column(vec![run(text.to_owned(), None)])
}

fn column(runs: Vec<Value>) -> Value {
    let block = json!({"type": "text", "props": {"maxLines": 1}, "children": runs});
    let row = json!({"type": "row", "props": {"gap": 0}, "children": [block]});
    json!({"type": "col", "props": {"gap": 0}, "children": [row]})
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{background, render};
    fn run(model: Value) -> Value {
        let tree = render::tree(
            &json!({"thread":{"model":model}}),
            &[json!({"type":"model"})],
            &mut background::Background::default(),
        );
        tree["children"][0]["children"][0]["children"][0].clone()
    }

    #[test]
    fn model_precedence_and_empty_fallback() {
        let display = run(json!({"display_name":"Alpha (preview)", "id":"beta"}));
        assert_eq!(display["children"][0], "Model: Alpha");
        assert_eq!(display["props"]["color"], "#008787");
        let fallback = run(json!({"display_name":false, "id":"beta (test)"}));
        assert_eq!(fallback["children"][0], "Model: beta");
        let empty = run(json!({"display_name":"", "id":"beta"}));
        assert_eq!(empty["children"][0], "codex");
        assert!(empty["props"].get("color").is_none());
    }

    #[test]
    fn drops_terminal_commands_and_never_inserts_a_spacer() {
        let name = "A\x1b]52;c;secret\x07B\u{9d}title\u{9c}C\x1b[2J\tD\x01\n\x1b[31mE\x1b[0m";
        assert_eq!(
            run(json!({"id":name}))["children"][0],
            "Model: ABC D[31mE[0m"
        );
    }

    #[test]
    fn oversized_model_is_cut_between_graphemes_and_loses_color() {
        let prefix = "x".repeat(16_384 - "Model: ".len() - 4);
        let model = run(json!({"id":format!("{prefix}👩‍🚀")}));
        assert_eq!(model["children"][0], format!("Model: {prefix}…"));
        assert!(model["props"].get("color").is_none());
    }

    #[test]
    fn context_and_model_are_fresh_across_threads() {
        let mut facts = background::Background::default();
        let draw = |id: usize, facts: &mut background::Background| {
            let name = format!("thread-{id}");
            let snapshot = json!({"thread":{"id":id.to_string(), "model":{"id":name},
            "usage":{"context":{"context_window_size":258400}}}});
            let tree = render::tree(
                &snapshot,
                &[json!({"type":"model"}), json!({"type":"context-window"})],
                facts,
            );
            let runs = &tree["children"][0]["children"][0]["children"];
            assert_eq!(runs[0]["children"][0], format!("Model: {name}"));
            assert_eq!(
                runs[1],
                json!({"type":"text","props":{"preserveWhitespace":true,"color":"#5f5f5f"},"children":["Win: 258.4k"]})
            );
        };
        for i in 0..300 {
            draw(i, &mut facts);
        }
        draw(0, &mut facts);
    }
}
