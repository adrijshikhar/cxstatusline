use super::*;
use crate::widgets::{Action, Condition, Kind};
use Action::*;

impl Action {
    fn binding(self) -> (char, &'static str) {
        match self {
            Label => ('e', "(e)dit label…"),
            Text => ('e', "(e)dit text"),
            Symbol => ('e', "(e)dit symbol"),
            Command => ('e', "(e)dit cmd"),
            Action::Hide(_) => ('h', "(h)ide…"),
            Precision => ('.', "(.) precision"),
            Brackets => ('b', "(b)rackets"),
            LevelColors => ('l', "(l)evel colors"),
            Fish => ('f', "(f)ish style"),
            Width => ('w', "(w)idth"),
            Glyph | ChangeSymbols => ('g', "(g)lyph"),
            LinkIde => ('l', "IDE (l)ink"),
            Progress => ('p', "(p)rogress toggle"),
            Inverse => ('u', "(u)sed/remaining"),
            CacheScope => ('t', "(t)urn/session"),
            Window => ('w', "(w)indow"),
            Remaining => ('u', "(u) show remaining"),
            Cursor => ('t', "(t)ime cursor"),
            CompactTime => ('s', "(s)hort time"),
            Timestamp => ('t', "(t)imestamp"),
            Hours => ('o', "(o)nly hours"),
            InvertFill => ('v', "in(v)ert fill"),
            Hour12 => ('f', "(f) 12 hours"),
            Weekday => ('w', "(w)eekday"),
            Zone => ('z', "(z)one"),
            Locale => ('l', "(l)ocale"),
            Home => ('h', "(h)ome ~"),
            Segments => ('s', "(s)egments"),
            Link => ('l', "(l)ink mode"),
            SandboxFormat => ('f', "(f)ormat"),
            NerdFont => ('n', "(n)erd font"),
            Refresh => ('f', "re(f)resh"),
            Preserve => ('p', "(p)reserve colors"),
        }
    }
}

pub(super) fn hints(out: &mut Vec<String>, common: &str, kind: Kind, meta: &Value) {
    let mut keys = Vec::new();
    let mut absolute = Vec::new();
    let mut display = Vec::new();
    for &action in kind.actions() {
        let hint = action.binding().1;
        match action {
            Hour12 | Weekday | Zone | Locale => absolute.push(hint),
            Cursor | InvertFill => display.push(hint),
            _ => keys.push(hint),
        }
    }
    out.push(format!("{common}, {}", keys.join(", ")));
    if !absolute.is_empty() && meta["absolute"] == "true" {
        out.push(absolute.join("   "));
    }
    if !display.is_empty() && !meta["display"].is_null() {
        out.push(display.join("   "));
    }
}

fn edit(field: Field, value: &Value, default: &str) -> Prompt {
    let mut prompt = Prompt::new(field, value.as_str().unwrap_or(default).into());
    prompt.default = default.into();
    prompt
}
const SYMBOLS: [(&str, &str, &str); 2] = [
    ("symbolInsertions", "Insertions", "+"),
    ("symbolDeletions", "Deletions", "-"),
];
fn display_modes(kind: Kind) -> &'static [&'static str] {
    match kind {
        Kind::ContextBar => &[
            "progress-short",
            "progress",
            "slider",
            "slider-only",
            "line",
        ],
        Kind::ContextPercentage | Kind::ContextPercentageUsable => &["", "slider", "slider-only"],
        _ => &[
            "time",
            "progress",
            "progress-short",
            "slider",
            "slider-only",
            "line",
        ],
    }
}
pub(super) fn description(kind: Kind, w: &Value) -> Vec<String> {
    let m = &w["metadata"];
    let mut labels = Vec::new();
    let flag = |k: &str| m[k] == "true";
    let mut add = |s: &str| labels.push(s.to_owned());
    if w["preserveColors"] == true {
        add("preserve");
    }
    if let Some(v) = m["brackets"].as_str() {
        add(&format!("brackets {v}"));
    }
    if flag("levelColors") {
        add("level colors");
    }
    if kind == Kind::SandboxStatus {
        add(m["format"].as_str().unwrap_or("glyph"));
        if flag("nerdFont") {
            add("nerd font");
        }
    }
    if flag("abbreviateHome") {
        add("~");
    }
    if let Some(n) = m["segments"].as_str() {
        add(&format!("segments: {n}"));
    }
    if let Some(s) = m["linkToIDE"].as_str() {
        add(&format!("link-{s}"));
    }
    if let Some(s) = m["linkTo"].as_str() {
        add(&format!(
            "link: {}",
            match s {
                "vscode" => "VS Code",
                "cursor" => "Cursor",
                "zed" => "Zed",
                _ => s,
            }
        ));
    }
    if flag("inverse") {
        add("remaining");
    }
    match m["display"].as_str().unwrap_or(display_modes(kind)[0]) {
        "progress" => add("long bar"),
        "progress-short" => add("medium bar"),
        "slider" => add("short bar"),
        "slider-only" => add("short bar only"),
        "line" => add("line bar"),
        _ => (),
    }
    if kind.actions().contains(&Remaining) {
        add(if flag("invert") { "remaining" } else { "used" });
    } else if flag("invert") {
        add("inverted");
    }
    for (k, v) in [
        ("cursor", "time cursor"),
        ("compact", "compact"),
        ("hours", "hours only"),
        ("absolute", "date"),
        ("hour12", "12hr"),
        ("weekday", "weekday"),
        ("cacheScopeSession", "session"),
    ] {
        if flag(k) {
            add(v);
        }
    }
    if let Some(t) = m["timezone"].as_str() {
        add(&format!("tz: {t}"));
    }
    if let Some(t) = m["locale"].as_str() {
        add(&format!("locale: {t}"));
    }
    if kind.is_speed() {
        match m["windowSeconds"].as_str().unwrap_or("0") {
            "0" => add("session avg"),
            s => add(&format!("{s}s window")),
        }
    }
    if let Some(s) = w["numberFormat"]["style"].as_str() {
        add(s);
    }
    let mut parts = vec![];
    if !labels.is_empty() {
        parts.push(labels.join(", "));
    }
    if let Some(s) = m["hide"].as_str() {
        parts.push(format!("hide: {s}"));
    }
    if kind.is_speed() && parts.len() > 1 {
        return vec![parts.join(") (")];
    }
    parts
}
impl Editor {
    fn flag(&mut self, k: &str, explicit: bool) {
        let value = if self.item()["metadata"][k] == "true" {
            explicit.then_some("false")
        } else {
            Some("true")
        };
        self.metadata(k, value);
    }
    fn cycle(&mut self, k: &str, modes: &[&str]) {
        let i = modes
            .iter()
            .position(|s| self.item()["metadata"][k] == *s)
            .unwrap_or_default();
        let next = modes[(i + 1) % modes.len()];
        self.metadata(k, (!next.is_empty()).then_some(next));
    }
    pub(super) fn shortcut(&mut self, kind: Kind, ch: char) {
        let meta = &self.item()["metadata"];
        let Some(action) = kind.actions().iter().copied().find(|a| a.binding().0 == ch) else {
            return;
        };
        let timer = kind.actions().contains(&Timestamp);
        match action {
            Label => self.prompt = Some(edit(Field::Label, &meta["label"], kind.label())),
            Text => self.prompt = Some(edit(Field::Text, &self.item()["customText"], "")),
            Symbol => self.prompt = Some(edit(Field::Symbol, &self.item()["customSymbol"], "")),
            Command => self.prompt = Some(edit(Field::Command, &self.item()["commandPath"], "")),
            Home => {
                self.metadata("fishStyle", None);
                self.flag("abbreviateHome", false);
            }
            Action::Hide(_) => {
                self.picker.values = meta["hide"]
                    .as_str()
                    .unwrap_or_default()
                    .split(',')
                    .filter(|s| !s.is_empty())
                    .map(|s| s.trim().into())
                    .collect();
                self.go(Page::Hide);
            }
            Brackets => self.cycle("brackets", &["", "()", "[]", "{}", "<>"]),
            LevelColors => self.flag("levelColors", false),
            Fish => {
                self.metadata("abbreviateHome", None);
                self.metadata("segments", None);
                self.flag("fishStyle", false);
            }
            Link => self.cycle("linkTo", &["", "file", "vscode", "cursor", "zed"]),
            LinkIde => self.cycle("linkToIDE", &["", "vscode", "cursor", "zed"]),
            Glyph => {
                let default = if kind == Kind::GitBranch { "⎇" } else { "" };
                self.prompt = Some(edit(Field::Glyph, &self.item()["character"], default));
            }
            ChangeSymbols => {
                self.picker.values = SYMBOLS
                    .iter()
                    .map(|p| meta[p.0].as_str().unwrap_or(p.2).into())
                    .collect();
                self.go(Page::Symbols)
            }
            Segments => {
                self.prompt = Some(Prompt::new(
                    Field::Segments,
                    meta["segments"].as_str().unwrap_or_default().into(),
                ))
            }
            Window => {
                self.prompt = Some(Prompt::new(
                    Field::Window,
                    meta["windowSeconds"].as_str().unwrap_or("0").into(),
                ))
            }
            Width => {
                self.prompt = Some(Prompt::new(
                    Field::Max,
                    self.item()["maxWidth"]
                        .as_u64()
                        .map(|n| n.to_string())
                        .unwrap_or_default(),
                ))
            }
            Refresh => {
                self.prompt = Some(Prompt::new(
                    Field::Refresh,
                    self.item()["refreshMs"]
                        .as_u64()
                        .map(|n| n.to_string())
                        .unwrap_or_default(),
                ))
            }
            Preserve => toggle(self.item_mut(), "preserveColors"),
            SandboxFormat => self.cycle("format", &["glyph", "text", "word"]),
            NerdFont => self.flag("nerdFont", false),
            Progress => {
                self.cycle("display", display_modes(kind));
                if self.item()["metadata"]["display"] == "time" {
                    self.metadata("cursor", None);
                    if timer {
                        self.metadata("invert", None);
                    }
                } else if timer {
                    for key in [
                        "compact", "hours", "absolute", "hour12", "weekday", "timezone", "locale",
                    ] {
                        self.metadata(key, None);
                    }
                }
            }
            Inverse => self.flag("inverse", false),
            Remaining => self.flag("invert", true),
            Cursor if !meta["display"].is_null() && meta["display"] != "time" => {
                self.flag("cursor", true)
            }
            CacheScope => self.flag("cacheScopeSession", false),
            InvertFill => self.flag("invert", true),
            CompactTime => self.flag("compact", true),
            Hours => self.flag("hours", true),
            Timestamp => self.flag("absolute", true),
            Hour12 if meta["absolute"] == "true" => self.flag("hour12", true),
            Weekday if meta["absolute"] == "true" => self.flag("weekday", true),
            Zone | Locale if meta["absolute"] == "true" => {
                let locale = action == Locale;
                let current = meta[if locale { "locale" } else { "timezone" }]
                    .as_str()
                    .unwrap_or_default()
                    .to_owned();
                self.picker.search.clear();
                self.go(if locale { Page::Locale } else { Page::Zone });
                self.index = self
                    .choices()
                    .iter()
                    .position(|p| p.0 == current)
                    .unwrap_or_default();
            }
            Precision => {
                let w = self.item_mut();
                match w["numberFormat"]["style"].as_str() {
                    Some("compact") if !kind.is_speed() => {
                        w["numberFormat"]["style"] = "whole".into()
                    }
                    Some("compact" | "whole") => {
                        w.as_object_mut().unwrap().remove("numberFormat");
                    }
                    _ => w["numberFormat"]["style"] = "compact".into(),
                }
            }
            Cursor | Hour12 | Weekday | Zone | Locale => (),
        }
    }
}
impl Editor {
    fn choices(&self) -> Vec<(&'static str, &'static str)> {
        let query = self.picker.search.to_lowercase();
        if self.page == Page::Locale {
            static DATA: std::sync::LazyLock<Vec<[&str; 3]>> = std::sync::LazyLock::new(|| {
                serde_json::from_str(include_str!("locales.json")).unwrap()
            });
            DATA.iter()
                .filter(|v| v.iter().any(|text| text.to_lowercase().contains(&query)))
                .map(|v| (v[0], v[1]))
                .collect()
        } else {
            ["UTC", "Local"]
                .into_iter()
                .chain(
                    chrono_tz::TZ_VARIANTS
                        .iter()
                        .map(|v| v.name())
                        .filter(|&s| s != "UTC"),
                )
                .filter(|s| s.to_lowercase().contains(&query))
                .map(|s| (s, ""))
                .collect()
        }
    }
    fn conditions(&self) -> &'static [Condition] {
        widgets::kind(self.item())
            .actions()
            .iter()
            .find_map(|a| match a {
                Action::Hide(c) => Some(*c),
                _ => None,
            })
            .unwrap_or_default()
    }
    pub(super) fn modifier_frame(&self, out: &mut Vec<String>, height: u16) {
        match self.page {
            Page::Hide => {
                out.push("Hide widget".into());
                let labels = self
                    .conditions()
                    .iter()
                    .map(|v| {
                        let mark = if self.picker.values.iter().any(|key| v.key == key) {
                            "x"
                        } else {
                            " "
                        };
                        format!("[{mark}] {}", v.label)
                    })
                    .collect();
                self.list(out, labels, self.index, height);
                out.push("Space toggle   Enter accept   Esc cancel".into());
            }
            Page::Symbols => {
                out.push("Git Changes symbols".into());
                for (i, (_, name, default)) in SYMBOLS.iter().enumerate() {
                    let value = &self.picker.values[i];
                    out.push(format!(
                        "{} {name:>12} symbol: {} (default: {default})",
                        if i == self.index { "▶" } else { " " },
                        if value.is_empty() {
                            "(none)".into()
                        } else {
                            plain(value)
                        }
                    ));
                }
                out.push("Tab reset   Shift+Tab clear both   Enter accept   Esc cancel".into());
            }
            _ => {
                out.push(
                    if self.page == Page::Zone {
                        "Time zone"
                    } else {
                        "Timestamp locale"
                    }
                    .into(),
                );
                out.push(format!("Search: {}", plain(&self.picker.search)));
                let n = (height as usize).saturating_sub(out.len() + 3).max(1);
                for (i, (value, hint)) in self
                    .choices()
                    .iter()
                    .enumerate()
                    .skip(self.index.saturating_sub(n / 2))
                    .take(n)
                {
                    out.push(format!(
                        "{}  {value}  {hint}",
                        if i == self.index { ">" } else { " " }
                    ));
                }
                out.push("↑ ↓ select   Enter accept   Esc cancel".into());
            }
        }
    }
    pub(super) fn modifier_key(&mut self, key: Key) {
        if key == Key::Esc {
            return self.go(Page::Items);
        }
        let i = self.index;
        match self.page {
            Page::Hide => {
                let conditions = self.conditions();
                match key {
                    Key::Up | Key::Down => {
                        let n = conditions.len();
                        step(&mut self.index, n, key == Key::Down);
                    }
                    Key::Char(' ') => {
                        let name = conditions[i].key.to_owned();
                        if self.picker.values.contains(&name) {
                            self.picker.values.retain(|s| s != &name);
                        } else {
                            self.picker.values.push(name);
                        }
                    }
                    Key::Enter => {
                        let s = self.picker.values.join(",");
                        self.metadata("hide", (!s.is_empty()).then_some(&s));
                        self.go(Page::Items);
                    }
                    _ => (),
                }
            }
            Page::Symbols => match key {
                Key::Up | Key::Down => self.index = 1 - i,
                Key::Char(c) if !c.is_control() => self.picker.values[i] = c.to_string(),
                Key::Tab => self.picker.values[i] = SYMBOLS[i].2.into(),
                Key::BackTab => self.picker.values.iter_mut().for_each(String::clear),
                Key::Backspace => self.picker.values[i].clear(),
                Key::Enter => {
                    for (i, (k, _, default)) in SYMBOLS.iter().enumerate() {
                        let v = self.picker.values[i].clone();
                        self.metadata(k, (v != *default).then_some(&v));
                    }
                    self.go(Page::Items);
                }
                _ => (),
            },
            _ => match key {
                Key::Char(c) => {
                    self.picker.search.push(c);
                    self.index = 0;
                }
                Key::Backspace => {
                    self.picker.search.pop();
                    self.index = 0;
                }
                Key::Up | Key::Down => {
                    let n = self.choices().len();
                    step(&mut self.index, n, key == Key::Down);
                }
                Key::Enter => {
                    if let Some(&(s, _)) = self.choices().get(i) {
                        let (k, d) = if self.page == Page::Zone {
                            ("timezone", "UTC")
                        } else {
                            ("locale", "en-US")
                        };
                        self.metadata(
                            k,
                            (s != d).then_some(if s == "Local" { "local" } else { s }),
                        );
                        self.go(Page::Items);
                    }
                }
                _ => (),
            },
        }
    }
}

#[test]
fn advertised_shortcuts_are_unambiguous() {
    for &kind in Kind::ALL {
        let mut reserved = "aidkcrmx ".to_owned();
        for &action in kind.actions() {
            let (key, label) = action.binding();
            assert!(!reserved.contains(key), "{kind:?}: duplicate {key}");
            assert!(label.contains(&format!("({key})")), "{kind:?}: {label}");
            reserved.push(key);
        }
    }
}
