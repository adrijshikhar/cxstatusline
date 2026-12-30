use super::*;
use crate::widgets::Kind;
use uuid::Uuid;
static GROUPS: std::sync::LazyLock<Vec<&str>> = std::sync::LazyLock::new(|| {
    let mut groups = vec!["All"];
    for kind in Kind::ALL {
        let category = kind.category();
        if !groups.contains(&category) {
            groups.push(category);
        }
    }
    groups
});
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
    fn options(&self) -> Vec<Kind> {
        if self.groups() {
            return Vec::new();
        }
        let group = self.group.unwrap_or_default();
        let search = self.search.to_lowercase();
        let mut choices: Vec<_> = Kind::ALL
            .iter()
            .copied()
            .filter(|kind| group == 0 || kind.category() == GROUPS[group])
            .filter(|kind| search.is_empty() || kind.name().to_lowercase().contains(&search))
            .collect();
        if !search.is_empty() {
            choices.sort_by_key(|kind| !kind.name().to_lowercase().starts_with(&search));
        }
        choices
    }
    fn insert(&self, row: &mut Vec<Value>, index: usize, kind: Kind, power: bool) -> usize {
        if self.action == 'c' {
            let item = &mut row[index];
            if item["type"] != kind.id() {
                crate::widgets::clear_command(item);
                if let Some(meta) = item.get_mut("metadata").and_then(Value::as_object_mut) {
                    meta.remove("label");
                    if meta.is_empty() {
                        item.as_object_mut().unwrap().remove("metadata");
                    }
                }
                item["type"] = kind.id().into();
            }
            return index;
        }
        let at = (index + usize::from(self.action == 'a')).min(row.len());
        row.insert(
            at,
            json!({"type":kind.id(),"id":Uuid::new_v4().to_string()}),
        );
        if power && !matches!(kind, Kind::Separator | Kind::FlexSeparator) {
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
pub(super) fn kind(w: &Value) -> Kind {
    Kind::parse(w["type"].as_str().unwrap()).expect("validated widget")
}
fn label(w: &Value) -> String {
    let kind = kind(w);
    let mut label = kind.name().to_owned();
    let meta = &w["metadata"];
    let detail = match kind {
        Kind::CustomText => Some(("customText", "Empty")),
        Kind::CustomSymbol => Some(("customSymbol", "Empty")),
        Kind::CustomCommand => Some(("commandPath", "No command")),
        Kind::Separator => Some(("character", "|")),
        _ => None,
    };
    if let Some((key, empty)) = detail {
        let detail = w[key].as_str().filter(|s| !s.is_empty()).unwrap_or(empty);
        label.push_str(&format!(" ({detail})"));
    }
    let mut values = modifiers::description(kind, w);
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
            && let Some(&kind) = self.picker.options().get(self.index)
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
            let names = if self.picker.groups() {
                GROUPS.to_vec()
            } else {
                self.picker.options().into_iter().map(Kind::name).collect()
            };
            let labels = names
                .into_iter()
                .enumerate()
                .map(|(i, name)| format!("{}. {name}", i + 1))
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
        let kind = kind(self.item());
        let actions =
            "(a)dd, (i)nsert, (d)elete, (k)lone, (c)lear, (r)aw value, (m)erge, Escape back";
        if self.moving {
            out.push("↑ ↓ move   Enter finish".into());
        } else {
            modifiers::hints(out, actions, kind, &self.item()["metadata"]);
        }
    }
    fn picker_key(&mut self, key: Key) {
        let options = self.picker.options();
        let len = if self.picker.groups() {
            GROUPS.len()
        } else {
            options.len()
        };
        match key {
            Key::Up | Key::Down => step(&mut self.index, len, key == Key::Down),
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
            let kind = kind(self.item());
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
                Key::Char(' ') if kind == Kind::Separator => {
                    let values = ["|", "-", ",", " "];
                    let at = values
                        .iter()
                        .position(|v| self.item()["character"] == *v)
                        .unwrap_or(0);
                    self.item_mut()["character"] = values[(at + 1) % values.len()].into();
                }
                Key::Char(ch) => self.shortcut(kind, ch),
                _ => {}
            }
        }
    }
}

#[test]
fn picker_offers_every_registered_widget() {
    let mut picker = Picker {
        group: Some(0),
        ..Default::default()
    };
    assert_eq!(picker.options(), Kind::ALL);
    for &kind in Kind::ALL {
        picker.group = GROUPS.iter().position(|&group| group == kind.category());
        assert!(picker.options().contains(&kind), "{kind:?}");
    }
}
