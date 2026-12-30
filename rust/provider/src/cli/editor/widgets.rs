use super::*;
use std::sync::LazyLock;
use uuid::Uuid;
pub(super) static MANIFEST: LazyLock<Value> =
    LazyLock::new(|| serde_json::from_str(include_str!("widgets.json")).unwrap());
const GROUPS: [&str; 12] = [
    "All",
    "Layout",
    "Core",
    "Git",
    "Context",
    "Tokens",
    "Cache",
    "Token Speed",
    "Usage",
    "Session",
    "Environment",
    "Custom",
];
#[derive(Default)]
pub(super) struct Picker {
    action: char,
    group: Option<usize>,
    pub search: String,
    pub values: Vec<String>,
}
impl Picker {
    fn groups(&self) -> bool {
        self.group.is_none() && self.search.is_empty()
    }
    fn options(&self) -> Vec<&'static str> {
        if self.groups() {
            return GROUPS.to_vec();
        }
        let group = self.group.unwrap_or_default();
        let search = self.search.to_lowercase();
        let mut choices: Vec<_> = MANIFEST
            .as_object()
            .unwrap()
            .iter()
            .filter(|(_, w)| group == 0 || w["category"] == GROUPS[group])
            .filter(|(_, w)| w["name"].as_str().unwrap().to_lowercase().contains(&search))
            .map(|(t, _)| t.as_str())
            .collect();
        if !search.is_empty() {
            choices.sort_by_key(|kind| !name(kind).to_lowercase().starts_with(&search));
        }
        choices
    }
    fn insert(&self, row: &mut Vec<Value>, index: usize, kind: &str, power: bool) -> usize {
        if self.action == 'c' {
            row[index]["type"] = kind.into();
            return index;
        }
        let at = (index + usize::from(self.action == 'a')).min(row.len());
        row.insert(at, json!({"type":kind,"id":Uuid::new_v4().to_string()}));
        if power && !matches!(kind, "separator" | "flex-separator") {
            let colors = [
                "bgRed",
                "bgGreen",
                "bgYellow",
                "bgBlue",
                "bgMagenta",
                "bgCyan",
                "bgWhite",
                "bgBrightBlack",
                "bgBrightRed",
                "bgBrightGreen",
                "bgBrightYellow",
                "bgBrightBlue",
                "bgBrightMagenta",
                "bgBrightCyan",
                "bgBrightWhite",
            ];
            let options: Vec<_> = colors
                .into_iter()
                .filter(|c| {
                    [at.wrapping_sub(1), at + 1]
                        .iter()
                        .all(|&i| row.get(i).is_none_or(|w| w["backgroundColor"] != *c))
                })
                .collect();
            row[at]["backgroundColor"] =
                options[Uuid::new_v4().as_bytes()[0] as usize % options.len()].into();
        }
        at
    }
}
pub(super) fn name(kind: &str) -> &'static str {
    MANIFEST[kind]["name"].as_str().unwrap_or("Widget")
}
fn label(w: &Value) -> String {
    let kind = w["type"].as_str().unwrap();
    let mut label = name(kind).to_owned();
    let mut values = vec![];
    let meta = &w["metadata"];
    match kind {
        "custom-text" | "custom-symbol" | "custom-command" | "separator" => {
            let (key, empty) = match kind {
                "custom-text" => ("customText", "Empty"),
                "custom-symbol" => ("customSymbol", "Empty"),
                "custom-command" => ("commandPath", "No command"),
                _ => ("character", "|"),
            };
            values.push(
                w[key]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .unwrap_or(empty)
                    .to_owned(),
            );
        }
        _ => {}
    }
    if !values.is_empty() {
        label.push_str(&format!(" ({})", values.join(", ")));
        values.clear();
    }
    values.extend(modifiers::description(kind, w));
    if meta["fishStyle"] == "true" {
        values.push("fish-style".into());
    }
    if let Some(s) = meta["label"].as_str() {
        values.push(format!("label: \"{s}\""));
    }
    if let Some(n) = w["maxWidth"].as_u64() {
        values.push(format!("max:{n}"));
    }
    if let Some(n) = w["refreshMs"].as_u64() {
        values.push(format!("refresh: {n}ms"));
    }
    if !values.is_empty() {
        label.push_str(&format!(" ({})", values.join(", ")));
    }
    label
}
impl Editor {
    pub(super) fn preview(&self) -> Value {
        let mut next = self.draft.clone();
        if self.page == Page::Picker
            && !self.picker.groups()
            && let Some(kind) = self.picker.options().get(self.index)
        {
            self.picker.insert(
                next["lines"][self.line].as_array_mut().unwrap(),
                self.widget,
                kind,
                self.draft["powerline"]["enabled"] == true,
            );
        }
        if self.page == Page::Themes {
            self.preview_theme(&mut next);
        }
        next
    }
    pub(super) fn metadata(&mut self, key: &str, value: Option<&str>) {
        let w = self.item_mut();
        if let Some(value) = value {
            w["metadata"][key] = json!(value);
        } else if let Some(meta) = w["metadata"].as_object_mut() {
            meta.remove(key);
            if meta.is_empty() {
                w.as_object_mut().unwrap().remove("metadata");
            }
        }
    }
    pub(super) fn widget_frame(&self, out: &mut Vec<String>, height: u16) {
        if !matches!(self.page, Page::Picker | Page::Items) {
            return self.modifier_frame(out, height);
        }
        if self.page == Page::Picker {
            let action = match self.picker.action {
                'a' => "ADD",
                'i' => "INSERT",
                _ => "CHANGE",
            };
            out.push(format!("[{action} WIDGET]"));
            out.push(format!("Search: {}", plain(&self.picker.search)));
            let labels = self
                .picker
                .options()
                .iter()
                .enumerate()
                .map(|(i, kind)| {
                    format!(
                        "{}. {}",
                        i + 1,
                        if self.picker.groups() {
                            kind
                        } else {
                            name(kind)
                        }
                    )
                })
                .collect();
            let height = if height <= 24 {
                height.saturating_sub(6)
            } else {
                height
            };
            self.list(out, labels, self.index, height);
            out.push(
                if self.picker.groups() {
                    "Search across all widget categories. Enter to choose"
                } else {
                    "Enter to add"
                }
                .into(),
            );
            return;
        }
        out.push(format!(
            "Edit Line {}{}",
            self.line + 1,
            if self.moving { " [MOVE MODE]" } else { "" }
        ));
        if self.row().is_empty() {
            out.push("No widgets yet. Press (a) to add one.".into());
            return;
        }
        self.list(
            out,
            self.row().iter().map(label).collect(),
            self.widget,
            height,
        );
        let kind = self.item()["type"].as_str().unwrap();
        let keys = MANIFEST[kind]["keys"].as_str().unwrap_or("");
        let actions =
            "(a)dd, (i)nsert, (d)elete, (k)lone, (c)lear, (r)aw value, (m)erge, Escape back";
        if self.moving {
            out.push("↑ ↓ move   Enter finish".into());
        } else {
            out.push(format!("{actions}, {keys}"));
            if kind.ends_with("-timer") && self.item()["metadata"]["absolute"] == "true" {
                out.push("(f) 12 hours   (w)eekday   (z)one   (l)ocale".into());
            }
            if kind.ends_with("-timer") && !self.item()["metadata"]["display"].is_null() {
                out.push("in(v)ert fill".into());
            }
            if kind.ends_with("-usage") && !self.item()["metadata"]["display"].is_null() {
                out.push("(t)ime cursor".into());
            }
        }
    }
    fn picker_key(&mut self, key: Key) {
        let options = self.picker.options();
        match key {
            Key::Up | Key::Down => step(&mut self.index, options.len(), key == Key::Down),
            Key::Esc if !self.picker.search.is_empty() => {
                self.picker.search.clear();
                self.index = 0;
            }
            Key::Esc if self.picker.group.is_some() => {
                self.index = self.picker.group.take().unwrap();
            }
            Key::Esc => self.go(Page::Items),
            Key::Enter if self.picker.groups() => {
                self.picker.group = Some(self.index);
                self.index = 0;
            }
            Key::Enter if self.index < options.len() => {
                let power = self.draft["powerline"]["enabled"] == true;
                self.widget = self.picker.insert(
                    self.draft["lines"][self.line].as_array_mut().unwrap(),
                    self.widget,
                    options[self.index],
                    power,
                );
                self.go(Page::Items);
            }
            Key::Char(ch) => {
                self.picker.search.push(ch);
                self.index = 0;
            }
            Key::Backspace => {
                self.picker.search.pop();
                self.index = 0;
            }
            _ => {}
        }
    }
    pub(super) fn widget_key(&mut self, key: KeyEvent) {
        if !matches!(self.page, Page::Picker | Page::Items) {
            return self.modifier_key(key.code);
        }
        if self.page == Page::Picker {
            return self.picker_key(key.code);
        }
        let n = self.row().len();
        let i = self.widget;
        if matches!(key.code, Key::Up | Key::Down) && n > 0 {
            step(&mut self.widget, n, key.code == Key::Down);
            let j = self.widget;
            if self.moving {
                self.row_mut().swap(i, j);
            }
        } else if self.moving {
            if matches!(key.code, Key::Enter | Key::Esc) {
                self.moving = false;
            }
        } else if key.code == Key::Esc {
            self.go(Page::Lines);
            self.index = self.line;
        } else if matches!(key.code, Key::Char('a' | 'i'))
            || n > 0 && matches!(key.code, Key::Left | Key::Right)
        {
            self.picker = Picker {
                action: match key.code {
                    Key::Char(ch) => ch,
                    _ => 'c',
                },
                ..Default::default()
            };
            self.go(Page::Picker);
        } else if n > 0 {
            let kind = self.item()["type"].as_str().unwrap().to_owned();
            match key.code {
                Key::Enter => self.moving = true,
                Key::Char('d') => {
                    self.row_mut().remove(i);
                    self.widget = i.min(n.saturating_sub(2));
                }
                Key::Char('c') => self.ask(Confirm::Clear),
                Key::Char('k') => {
                    let mut w = self.item().clone();
                    w["id"] = Uuid::new_v4().to_string().into();
                    self.row_mut().insert(i + 1, w);
                    self.widget += 1;
                }
                Key::Char('r') => toggle(self.item_mut(), "rawValue"),
                Key::Char('x' | 'm') => {
                    let key = if key.code == Key::Char('x') {
                        "excludeFromAutoAlign"
                    } else {
                        "merge"
                    };
                    let w = self.item_mut();
                    if key == "merge" && i + 1 == n
                        || w[key] == "no-padding"
                        || key != "merge" && w[key] == true
                    {
                        w.as_object_mut().unwrap().remove(key);
                    } else {
                        w[key] = if w[key] == true {
                            json!("no-padding")
                        } else {
                            json!(true)
                        };
                    }
                }
                Key::Char(' ') if kind == "separator" => {
                    let values = ["|", "-", ",", " "];
                    let at = values
                        .iter()
                        .position(|v| self.item()["character"] == *v)
                        .unwrap_or(0);
                    self.item_mut()["character"] = values[(at + 1) % values.len()].into();
                }
                Key::Char('e')
                    if MANIFEST[&kind]["keys"]
                        .as_str()
                        .unwrap_or_default()
                        .contains("(e)") =>
                {
                    let (field, key) = match kind.as_str() {
                        "custom-text" => (Field::Text, "customText"),
                        "custom-symbol" => (Field::Symbol, "customSymbol"),
                        "custom-command" => (Field::Command, "commandPath"),
                        _ => (Field::Label, "label"),
                    };
                    let default = MANIFEST[&kind]["label"].as_str().unwrap_or("");
                    let value = if field == Field::Label {
                        &self.item()["metadata"][key]
                    } else {
                        &self.item()[key]
                    };
                    let mut prompt =
                        Prompt::new(field, value.as_str().unwrap_or(default).to_owned());
                    prompt.default = default.into();
                    self.prompt = Some(prompt);
                }
                Key::Char(ch) => self.shortcut(&kind, ch),
                _ => {}
            }
        }
    }
}
