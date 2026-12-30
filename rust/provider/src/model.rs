//! The fixed model-only layout used in the comparison. No user settings are read.

use serde_json::{Value, json};
use unicode_segmentation::UnicodeSegmentation;

const TEXT_BYTES: usize = 16_384;

pub fn tree(snapshot: &Value) -> Value {
    let model = &snapshot["thread"]["model"];
    let name = model["display_name"]
        .as_str()
        .or_else(|| model["id"].as_str());
    let mut props = json!({"preserveWhitespace": true});
    let text = match name {
        Some(name) if !name.is_empty() => {
            let short = name.split_once(" (").map_or(name, |(prefix, _)| prefix);
            let mut label = String::from("Model: ");
            append_plain(&mut label, short);
            if label.len() > TEXT_BYTES {
                // As in native/tree.ts, drop style and cut only between graphemes.
                let end = label
                    .grapheme_indices(true)
                    .take_while(|(i, _)| *i <= TEXT_BYTES - '…'.len_utf8())
                    .last()
                    .map_or(0, |(i, _)| i);
                label.truncate(end);
                label.push('…');
            } else {
                props["color"] = json!("#008787");
            }
            label
        }
        _ => "codex".to_owned(),
    };
    let run = json!({"type": "text", "props": props, "children": [text]});
    let block = json!({"type": "text", "props": {"maxLines": 1}, "children": [run]});
    let row = json!({"type": "row", "props": {"gap": 0}, "children": [block]});
    json!({"type": "col", "props": {"gap": 0}, "children": [row]})
}

// Model text is untrusted. Match terminal-sanitize followed by the plain widget
// renderer: tabs become spaces and even allowed SGR loses its ESC byte.
fn append_plain(out: &mut String, text: &str) {
    let mut chars = text.char_indices().peekable();
    while let Some((_, ch)) = chars.next() {
        let intro = match ch {
            '\x1b' => match chars.next() {
                Some((_, next)) => next,
                None => break,
            },
            '\u{9b}' => '[',
            '\u{90}' | '\u{98}' | '\u{9d}'..='\u{9f}' => ']',
            '\t' => {
                out.push(' ');
                continue;
            }
            _ if ch.is_control() => continue,
            _ => {
                out.push(ch);
                continue;
            }
        };
        match intro {
            '[' => {
                let start = chars.peek().map_or(text.len(), |&(i, _)| i);
                while chars.next_if(|&(_, c)| (' '..='?').contains(&c)).is_some() {}
                if let Some((end, 'm')) = chars.next_if(|&(_, c)| ('@'..='~').contains(&c)) {
                    let codes = &text[start..end];
                    if codes
                        .bytes()
                        .all(|b| matches!(b, b'0'..=b'9' | b';' | b':'))
                    {
                        out.push('[');
                        out.push_str(codes);
                        out.push('m');
                    }
                }
            }
            ']' | 'P' | 'X' | '^' | '_' => {
                // OSC, DCS, SOS, PM and APC. A fresh escape starts a new sequence.
                while let Some((_, c)) = chars.next_if(|&(_, c)| c != '\x1b') {
                    if matches!(c, '\x07' | '\u{9c}') {
                        break;
                    }
                }
            }
            ' '..='/' => {
                while chars.next_if(|&(_, c)| (' '..='/').contains(&c)).is_some() {}
                chars.next_if(|&(_, c)| ('0'..='~').contains(&c));
            }
            _ => {}
        }
    }
}
