use super::*;
use unicode_segmentation::UnicodeSegmentation;
#[derive(Clone, Copy, PartialEq)]
pub(super) enum Field {
    Export,
    Import,
    Threshold,
    Text,
    Symbol,
    Label,
    Command,
    Max,
    Refresh,
    Segments,
    Window,
    Glyph,
    Padding,
    Separator,
}
use Field::*;

pub(super) struct Prompt {
    pub field: Field,
    pub text: String,
    pos: usize,
    pub default: String,
}
impl Prompt {
    pub fn new(field: Field, text: String) -> Self {
        Self {
            field,
            pos: text.len(),
            text,
            default: String::new(),
        }
    }
    pub fn insert(&mut self, s: &str) {
        let clean: String = s.chars().filter(|c| !c.is_control()).collect();
        if matches!(self.field, Threshold | Max | Refresh | Segments | Window)
            && !clean.bytes().all(|c| c.is_ascii_digit())
        {
            return;
        }
        if matches!(self.field, Symbol | Glyph) {
            self.text = if clean
                .chars()
                .next()
                .is_some_and(|c| c == '\u{200d}' || c == '\u{fe0f}')
                || self.text.ends_with('\u{200d}')
            {
                format!("{}{clean}", self.text)
            } else {
                clean.graphemes(true).next().unwrap_or("").into()
            };
            self.pos = self.text.len();
        } else {
            self.text.insert_str(self.pos, &clean);
            self.pos += clean.len();
        }
    }
    pub fn frame(&self) -> Vec<String> {
        let (left, right) = self.text.split_at(self.pos);
        let cursor = right.graphemes(true).next().unwrap_or("");
        let value = format!(
            "{}\x1b[7m{}\x1b[27m{}",
            plain(left),
            plain(cursor),
            plain(&right[cursor.len()..])
        );
        let mut rows = vec![String::new()];
        let label = match self.field {
            Export | Import => {
                rows.push(
                    if self.field == Export {
                        "Enter the file path to export your configuration to:"
                    } else {
                        "Enter the file path to import configuration from:"
                    }
                    .into(),
                );
                format!("Path: {value}")
            }
            Threshold => format!("Enter compact threshold (1-99): {value}%"),
            Label => format!("Label: \"{value}\" (default: \"{}\")", plain(&self.default)),
            Text => format!("Enter custom text: {value}"),
            Command => format!("Enter command: {value}"),
            Symbol => format!(
                "Enter custom symbol: {}",
                if self.text.is_empty() {
                    "(empty)"
                } else {
                    &value
                }
            ),
            Glyph => format!(
                "Glyph: {} (default: {})",
                if self.text.is_empty() {
                    "(none)"
                } else {
                    &value
                },
                self.default
            ),
            Max => format!("Enter max width (blank for no limit): {value}"),
            Refresh => {
                format!("Enter refresh interval in ms (1000-86400000, blank for uncached): {value}")
            }
            Window => format!("Enter window in seconds (0-3600): {value}"),
            Segments => {
                format!("Enter number of segments to display (blank for full path): {value}")
            }
            Padding | Separator => {
                rows.push(
                    if self.field == Padding {
                        "Default Padding"
                    } else {
                        "Default Separator"
                    }
                    .into(),
                );
                value
            }
        };
        rows.push(label);
        rows.push("Enter apply   Escape cancel   Tab reset to default".into());
        rows
    }
    fn key(&mut self, key: KeyEvent) {
        let ctrl = key.modifiers.contains(KeyModifiers::CONTROL);
        let before = self.text[..self.pos]
            .grapheme_indices(true)
            .next_back()
            .map_or(0, |(n, _)| n);
        let after = self.pos
            + self.text[self.pos..]
                .graphemes(true)
                .next()
                .map_or(0, str::len);
        match key.code {
            Key::Char(ch) if !ctrl => self.insert(&ch.to_string()),
            Key::Left => self.pos = if ctrl { 0 } else { before },
            Key::Right => self.pos = if ctrl { self.text.len() } else { after },
            Key::Home => self.pos = 0,
            Key::End => self.pos = self.text.len(),
            Key::Backspace => {
                self.text.drain(before..self.pos);
                self.pos = before;
            }
            Key::Delete => {
                self.text.drain(self.pos..after);
            }
            Key::Tab if self.field == Glyph => {
                self.text = self.default.clone();
                self.pos = self.text.len();
            }
            _ => {}
        }
    }
}
impl Editor {
    pub(super) fn paste(&mut self, text: &str) {
        if let Some(prompt) = self.prompt.as_mut() {
            prompt.insert(text)
        } else if self.page == Page::Picker {
            self.picker
                .search
                .extend(text.chars().filter(|ch| !ch.is_control()));
            self.index = 0;
        }
    }
    pub(super) fn input_key(&mut self, key: KeyEvent) {
        let mut prompt = self.prompt.take().unwrap();
        let field = prompt.field;
        if key.code == Key::Esc {
            if matches!(field, Import | Export) {
                self.go(Page::Main);
            }
            return;
        }
        if field == Label && key.code == Key::Tab {
            self.metadata("label", None);
            return;
        }
        if key.code != Key::Enter {
            prompt.key(key);
            self.prompt = Some(prompt);
            return;
        }
        let text = prompt.text.as_str();
        let number = text.parse::<u64>().ok();
        match field {
            Export => {
                if self.export(text).is_err() {
                    self.notice = "Could not export settings.".into();
                }
            }
            Import => {
                if let Err(e) = self.import(text) {
                    self.notice = e.to_string();
                }
            }
            Threshold => match number {
                Some(v @ 1..=99) => {
                    self.draft["compactThreshold"] = json!(v);
                    self.draft["flexMode"] = json!("full-until-compact");
                }
                Some(v) => {
                    self.notice = format!("Value must be between 1 and 99 (you entered {v})")
                }
                None => self.notice = "Please enter a valid number".into(),
            },
            Text | Symbol | Command | Glyph => {
                let k = match field {
                    Text => "customText",
                    Symbol => "customSymbol",
                    Command => "commandPath",
                    _ => "character",
                };
                self.item_mut()[k] = json!(text);
            }
            Max | Refresh => {
                let k = if field == Max {
                    "maxWidth"
                } else {
                    "refreshMs"
                };
                if text.is_empty() {
                    self.item_mut().as_object_mut().unwrap().remove(k);
                } else if let Some(n) = number.filter(|n| {
                    if field == Refresh {
                        (1000..=86400000).contains(n)
                    } else {
                        *n > 0
                    }
                }) {
                    self.item_mut()[k] = json!(n);
                } else {
                    self.notice = "Please enter a valid number".into();
                }
            }
            Label => self.metadata("label", Some(text)),
            Window => {
                if number.is_some_and(|v| v <= 3600) {
                    self.metadata("windowSeconds", Some(text));
                } else {
                    self.notice = "Please enter a valid number".into();
                }
            }
            Segments => self.metadata("segments", (!text.is_empty()).then_some(text)),
            Padding | Separator => self.set_spacing(field, text),
        }
        if !self.notice.is_empty()
            && self.page == Page::Main
            && matches!(field, Export | Import)
            && !self.notice.starts_with("Exported to")
            || !self.notice.is_empty() && field == Threshold
        {
            self.prompt = Some(prompt);
        }
    }
}
