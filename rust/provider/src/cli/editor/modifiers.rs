use super::*;
use widgets::MANIFEST;
const SYMBOLS: [(&str, &str, &str); 2] = [
    ("symbolInsertions", "Insertions", "+"),
    ("symbolDeletions", "Deletions", "-"),
];
fn display_modes(kind: &str) -> &'static [&'static str] {
    match kind {
        "context-bar" => &[
            "progress-short",
            "progress",
            "slider",
            "slider-only",
            "line",
        ],
        "context-percentage" | "context-percentage-usable" => &["", "slider", "slider-only"],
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
pub(super) fn description(kind: &str, w: &Value) -> Vec<String> {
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
    if kind == "sandbox-status" {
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
    if kind.ends_with("-usage") {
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
    if kind.ends_with("-speed") {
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
    if kind.ends_with("-speed") && parts.len() > 1 {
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
    pub(super) fn shortcut(&mut self, kind: &str, ch: char) {
        let meta = &self.item()["metadata"];
        let timer = kind.ends_with("-timer");
        let usage = kind.ends_with("-usage");
        let cwd = kind == "current-working-dir";
        let keys = MANIFEST[kind]["keys"].as_str().unwrap_or_default();
        match ch {
            'h' if cwd => {
                self.metadata("fishStyle", None);
                self.flag("abbreviateHome", false);
            }
            'h' if MANIFEST[kind]["hide"].is_array() => {
                self.picker.values = meta["hide"]
                    .as_str()
                    .unwrap_or_default()
                    .split(',')
                    .filter(|s| !s.is_empty())
                    .map(|s| s.trim().into())
                    .collect();
                self.go(Page::Hide);
            }
            'b' if kind == "thinking-effort" => {
                self.cycle("brackets", &["", "()", "[]", "{}", "<>"])
            }
            'l' if kind == "thinking-effort" => self.flag("levelColors", false),
            'f' if cwd || kind == "git-branch" => {
                self.metadata("abbreviateHome", None);
                self.metadata("segments", None);
                self.flag("fishStyle", false);
            }
            'l' if cwd => self.cycle("linkTo", &["", "file", "vscode", "cursor", "zed"]),
            'l' if kind == "git-root-dir" => {
                self.cycle("linkToIDE", &["", "vscode", "cursor", "zed"])
            }
            'g' if cwd || kind == "git-branch" => {
                let default = if cwd { "" } else { "⎇" };
                let mut prompt = Prompt::new(
                    Field::Glyph,
                    self.item()["character"].as_str().unwrap_or(default).into(),
                );
                prompt.default = default.into();
                self.prompt = Some(prompt);
            }
            'g' if kind == "git-changes" => {
                self.picker.values = SYMBOLS
                    .iter()
                    .map(|p| meta[p.0].as_str().unwrap_or(p.2).into())
                    .collect();
                self.go(Page::Symbols)
            }
            's' if cwd => {
                self.prompt = Some(Prompt::new(
                    Field::Segments,
                    meta["segments"].as_str().unwrap_or_default().into(),
                ))
            }
            'w' if kind.ends_with("-speed") => {
                self.prompt = Some(Prompt::new(
                    Field::Window,
                    meta["windowSeconds"].as_str().unwrap_or("0").into(),
                ))
            }
            'w' if keys.contains("(w)idth") => {
                self.prompt = Some(Prompt::new(
                    Field::Max,
                    self.item()["maxWidth"]
                        .as_u64()
                        .map(|n| n.to_string())
                        .unwrap_or_default(),
                ))
            }
            'f' if kind == "custom-command" => {
                self.prompt = Some(Prompt::new(
                    Field::Refresh,
                    self.item()["refreshMs"]
                        .as_u64()
                        .map(|n| n.to_string())
                        .unwrap_or_default(),
                ))
            }
            'p' if kind == "custom-command" => toggle(self.item_mut(), "preserveColors"),
            'f' if kind == "sandbox-status" => self.cycle("format", &["glyph", "text", "word"]),
            'n' if kind == "sandbox-status" => self.flag("nerdFont", false),
            'p' if keys.contains("(p)") => {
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
            'u' if kind.starts_with("context-percentage") => self.flag("inverse", false),
            'u' if usage => self.flag("invert", true),
            't' if usage && !meta["display"].is_null() && meta["display"] != "time" => {
                self.flag("cursor", true)
            }
            't' if kind == "cache-hit-rate" => self.flag("cacheScopeSession", false),
            'v' if timer => self.flag("invert", true),
            's' if timer => self.flag("compact", true),
            'o' if timer => self.flag("hours", true),
            't' if timer => self.flag("absolute", true),
            'f' if timer && meta["absolute"] == "true" => self.flag("hour12", true),
            'w' if timer && meta["absolute"] == "true" => self.flag("weekday", true),
            'z' | 'l' if timer && meta["absolute"] == "true" => {
                let locale = ch == 'l';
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
            '.' if keys.contains("(.)") => {
                let w = self.item_mut();
                match w["numberFormat"]["style"].as_str() {
                    Some("compact") if !kind.ends_with("-speed") => {
                        w["numberFormat"]["style"] = "whole".into()
                    }
                    Some("compact" | "whole") => {
                        w.as_object_mut().unwrap().remove("numberFormat");
                    }
                    _ => w["numberFormat"]["style"] = "compact".into(),
                }
            }
            _ => (),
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
    fn conditions(&self) -> &[Value] {
        MANIFEST[self.item()["type"].as_str().unwrap()]["hide"]
            .as_array()
            .unwrap()
    }
    pub(super) fn modifier_frame(&self, out: &mut Vec<String>, height: u16) {
        match self.page {
            Page::Hide => {
                out.push("Hide widget".into());
                let labels = self
                    .conditions()
                    .iter()
                    .map(|v| {
                        let mark = if self.picker.values.iter().any(|key| v["key"] == *key) {
                            "x"
                        } else {
                            " "
                        };
                        format!("[{mark}] {}", v["label"].as_str().unwrap())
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
                        let name = conditions[i]["key"].as_str().unwrap().to_owned();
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
