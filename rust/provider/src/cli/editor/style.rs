use super::*;
#[derive(Default)]
pub(super) struct State {
    background: bool,
    show_separators: bool,
    palette: usize,
    pub entry: String,
    first: Option<String>,
    gradient: bool,
    pub part: usize,
    pub hex_shape: bool,
}
const COLORS: [&str; 16] = [
    "black",
    "red",
    "green",
    "yellow",
    "blue",
    "magenta",
    "cyan",
    "white",
    "brightBlack",
    "brightRed",
    "brightGreen",
    "brightYellow",
    "brightBlue",
    "brightMagenta",
    "brightCyan",
    "brightWhite",
];
const TYPES: [&str; 4] = ["token", "speed", "percent", "memory"];
fn gradient_names() -> Vec<String> {
    let data: Value = serde_json::from_str(include_str!("../../layout/gradients.json")).unwrap();
    let mut keys = data
        .as_object()
        .unwrap()
        .keys()
        .cloned()
        .collect::<Vec<_>>();
    keys.push("Custom (two hex stops)".into());
    keys
}
fn show(value: &Value) -> String {
    value.as_str().map_or("none".into(), |s| format!("{s:?}"))
}
fn foreground(value: &Value) -> &str {
    value.as_str().unwrap_or("none")
}
pub(super) fn reset(item: &mut Value) {
    for key in ["color", "backgroundColor", "bold", "dim"] {
        item.as_object_mut().unwrap().remove(key);
    }
}
fn bg(name: &str) -> String {
    format!("bg{}{}", name[..1].to_ascii_uppercase(), &name[1..])
}
fn cycle_color(item: &mut Value, field: &str, forward: bool, default: &str) {
    let background = field.to_lowercase().contains("background");
    let mut names: Vec<String> = COLORS
        .iter()
        .map(|name| {
            if background {
                bg(name)
            } else {
                name.to_string()
            }
        })
        .collect();
    if background || field.starts_with("override") {
        names.insert(0, "none".into());
    }
    let value = item[field].as_str().unwrap_or(default);
    let mut index = names
        .iter()
        .position(|name| name == value)
        .unwrap_or_default();
    step(&mut index, names.len(), forward);
    if names[index] == "none" {
        item.as_object_mut().unwrap().remove(field);
    } else {
        item[field] = json!(names[index]);
    }
}
fn palette_name(index: usize) -> String {
    if index < 16 {
        let mut name = COLORS[index].trim_start_matches("bright").to_string();
        name[..1].make_ascii_uppercase();
        return format!("{}{name}", if index >= 8 { "Bright " } else { "" });
    }
    if index >= 232 {
        let v = 8 + (index - 232) * 10;
        return format!("#{v:02X}{v:02X}{v:02X}");
    }
    let cube = [0, 95, 135, 175, 215, 255];
    let n = index - 16;
    format!(
        "#{:02X}{:02X}{:02X}",
        cube[n / 36],
        cube[n / 6 % 6],
        cube[n % 6]
    )
}

const MODES: [&str; 3] = ["full", "full-minus-40", "full-until-compact"];
impl Editor {
    pub(super) fn open_width(&mut self) {
        self.go(Page::Width);
        self.index = MODES
            .iter()
            .position(|m| self.draft["flexMode"] == *m)
            .unwrap_or_default();
    }
    pub(super) fn style_frame(&self, out: &mut Vec<String>, height: u16) {
        let s = &self.draft;
        match self.page {
            Page::Width => {
                out.push("Terminal Width — Where long rows are cut".into());
                let rows = [
                    "Full width always",
                    "Full width minus 40",
                    "Full width until compact",
                ]
                .iter()
                .enumerate()
                .map(|(i, label)| {
                    let active = s["flexMode"] == MODES[i];
                    if i == 2 {
                        format!(
                            "{label} (threshold {}%{})",
                            s["compactThreshold"],
                            if active { ", active" } else { "" }
                        )
                    } else {
                        format!(
                            "{label}{}",
                            if active {
                                " (active)"
                            } else if i == 0 {
                                " (default)"
                            } else {
                                ""
                            }
                        )
                    }
                })
                .collect();
                self.list(out, rows, self.index, height);
            }
            Page::Overrides => {
                out.push(
                    "Global Overrides — Configure rendering-wide padding, separators and styles."
                        .into(),
                );
                out.push(format!("Global Bold: {} (o)", enabled(&s["globalBold"])));
                out.push(format!(
                    "Minimalist Mode: {} (m)",
                    enabled(&s["minimalistMode"])
                ));
                out.push(format!(
                    "Number Formatting: {} (n)",
                    if s["numberFormat"].is_null() {
                        "default"
                    } else {
                        "customized"
                    }
                ));
                out.push(format!(
                    "Default Padding: {} (p)",
                    show(&s["defaultPadding"])
                ));
                out.push(format!(
                    "Padding Side: {} (d)",
                    foreground(&s["defaultPaddingSide"])
                ));
                out.push(format!(
                    "Override FG: {} (f) cycle, (x) clear, (g) gradient",
                    plain(foreground(&s["overrideForegroundColor"]))
                ));
                if s["powerline"]["enabled"] == true {
                    out.push("Override BG: disabled while Powerline is active".into());
                    out.push("Default Separator: disabled while Powerline is active".into());
                } else {
                    out.push(format!(
                        "Override BG: {} (b) cycle, (c) clear",
                        plain(foreground(&s["overrideBackgroundColor"]))
                    ));
                    out.push(format!(
                        "Default Separator: {} (s)",
                        show(&s["defaultSeparator"])
                    ));
                    out.push(format!(
                        "Inherit Separator Colors: {} (i)",
                        enabled(&s["inheritSeparatorColors"])
                    ));
                }
                out.push("Escape to go back".into());
            }
            Page::Colors => {
                out.push(format!(
                    "Colors — Line {} [{}]",
                    self.line + 1,
                    if self.style.background {
                        "Background"
                    } else {
                        "Foreground"
                    }
                ));
                let items = self.color_items();
                self.list(
                    out,
                    items
                        .iter()
                        .map(|(_, w)| widgets::name(w["type"].as_str().unwrap()).to_string())
                        .collect(),
                    self.index,
                    height,
                );
                out.push(format!(
                    "(s)how separators: {}   ← → cycle {}    (f) swap",
                    if self.style.show_separators {
                        "ON"
                    } else {
                        "OFF"
                    },
                    if self.style.background {
                        "background"
                    } else {
                        "foreground"
                    }
                ));
                out.push("(b)old   (d)im   (r)eset   (c)lear   (h)ex   (a)NSI 256".into());
            }
            Page::Palette => {
                out.push(format!(
                    "Select {} Color",
                    if self.style.background {
                        "Background"
                    } else {
                        "Foreground"
                    }
                ));
                let n = self.style.palette;
                out.push(format!(
                    "ANSI {n}  {}   typed: {}",
                    palette_name(n),
                    self.style.entry
                ));
                for start in
                    ((n / 18 * 18).saturating_sub(36)..=(n / 18 * 18 + 36).min(255)).step_by(18)
                {
                    out.push(
                        (start..(start + 18).min(256))
                            .map(|v| {
                                format!("\x1b[48;5;{v}m{}\x1b[0m", if v == n { "<>" } else { "  " })
                            })
                            .collect(),
                    );
                }
            }
            Page::Gradient => {
                out.push("Select Gradient".into());
                for (i, name) in gradient_names().iter().enumerate() {
                    out.push(format!(
                        "{} {name}",
                        if i == self.index { "▶" } else { " " }
                    ));
                }
            }
            Page::Hex => {
                if self.style.gradient {
                    if let Some(start) = &self.style.first {
                        out.push("Enter END hex color:".into());
                        out.push(format!("Start: #{start}"));
                    } else {
                        out.push("Enter START hex color:".into());
                    }
                    out.push(format!("#{:_<6}", self.style.entry));
                } else {
                    out.push(format!("Hex: #{:<6}   Enter apply", self.style.entry));
                }
            }
            Page::Numbers => {
                out.push("Number Formatting".into());
                for (i, name) in TYPES.iter().enumerate() {
                    let style = s["numberFormat"][*name]["style"]
                        .as_str()
                        .filter(|v| *v != "precise")
                        .unwrap_or("precise (default)");
                    out.push(format!(
                        "{} {name:>7}: {style}",
                        if i == self.index { "▶" } else { " " }
                    ));
                }
            }
            _ => self.power_frame(out, height),
        }
    }

    fn color_items(&self) -> Vec<(usize, &Value)> {
        self.row()
            .iter()
            .enumerate()
            .filter(|(_, w)| {
                w["type"] != "flex-separator"
                    && (self.style.show_separators || w["type"] != "separator")
            })
            .collect()
    }
    fn color_field(&self) -> &'static str {
        if self.style.background {
            "backgroundColor"
        } else {
            "color"
        }
    }
    fn colors_key(&mut self, key: Key) {
        let items = self.color_items();
        if matches!(key, Key::Up | Key::Down) {
            let n = items.len();
            step(&mut self.index, n, key == Key::Down);
            return;
        }
        if key == Key::Esc {
            self.go(Page::ColorLines);
            self.index = self.line;
            self.style = State::default();
            return;
        }
        if key == Key::Char('s') {
            self.style.show_separators = !self.style.show_separators;
            self.index = 0;
            return;
        }
        let Some(&(i, _)) = items.get(self.index) else {
            return;
        };
        self.widget = i;
        let field = self.color_field();
        match key {
            Key::Char('f') => self.style.background = !self.style.background,
            Key::Left | Key::Right => {
                cycle_color(self.item_mut(), field, key == Key::Right, "white")
            }
            Key::Char('b') => toggle(self.item_mut(), "bold"),
            Key::Char('d') => {
                let w = self.item_mut();
                if w["dim"] == "parens" {
                    w.as_object_mut().unwrap().remove("dim");
                } else {
                    w["dim"] = if w["dim"] == true {
                        json!("parens")
                    } else {
                        json!(true)
                    };
                }
            }
            Key::Char('c') => self.ask(Confirm::ClearStyles),
            Key::Char('r') => reset(self.item_mut()),
            Key::Char('h') => {
                self.style.entry.clear();
                self.style.gradient = false;
                self.page = Page::Hex;
            }
            Key::Char('a') => {
                self.style.entry.clear();
                let value = self.item()[field].as_str().unwrap_or("white");
                self.style.palette = value
                    .strip_prefix("ansi256:")
                    .and_then(|s| s.parse().ok())
                    .filter(|i| *i < 256)
                    .unwrap_or_else(|| {
                        COLORS
                            .iter()
                            .position(|v| *v == value || bg(v) == value)
                            .map_or(0, |n| {
                                [
                                    16, 160, 70, 178, 26, 96, 30, 188, 59, 203, 155, 227, 111, 140,
                                    80, 231,
                                ][n]
                            })
                    });
                self.page = Page::Palette;
            }
            _ => {}
        }
    }
    fn palette_key(&mut self, key: Key) {
        let n = self.style.palette;
        match key {
            Key::Esc => self.page = Page::Colors,
            Key::Enter => {
                let field = self.color_field();
                self.item_mut()[field] = format!("ansi256:{n}").into();
                self.page = Page::Colors;
            }
            Key::Left | Key::Right | Key::Down | Key::Up => {
                let delta = match key {
                    Key::Left => 255,
                    Key::Right => 1,
                    Key::Up => 250,
                    _ => 6,
                };
                self.style.palette = (n + delta) % 256;
                self.style.entry.clear();
            }
            Key::Backspace => {
                self.style.entry.pop();
                self.style.palette = self.style.entry.parse().unwrap_or_default();
            }
            Key::Char(c) if c.is_ascii_digit() => {
                if self.style.entry.len() >= 3 {
                    self.style.entry.clear();
                }
                self.style.entry.push(c);
                self.style.palette = self
                    .style
                    .entry
                    .parse::<usize>()
                    .unwrap_or_default()
                    .min(255);
            }
            _ => {}
        }
    }
    fn hex_key(&mut self, key: Key) {
        match key {
            Key::Esc => {
                self.page = if self.style.gradient {
                    Page::Gradient
                } else {
                    Page::Colors
                }
            }
            Key::Char(c) if c.is_ascii_hexdigit() && self.style.entry.len() < 6 => {
                self.style.entry.push(c.to_ascii_uppercase())
            }
            Key::Backspace => {
                self.style.entry.pop();
            }
            Key::Enter if self.style.entry.len() == 6 => {
                let value = std::mem::take(&mut self.style.entry);
                if !self.style.gradient {
                    let field = self.color_field();
                    self.item_mut()[field] = format!("hex:{value}").into();
                    self.page = Page::Colors;
                } else if let Some(start) = self.style.first.take() {
                    self.draft["overrideForegroundColor"] =
                        format!("gradient:{start}-{value}").into();
                    self.go(Page::Overrides);
                } else {
                    self.style.first = Some(value);
                }
            }
            _ => {}
        }
    }
    pub(super) fn style_key(&mut self, event: KeyEvent) {
        let key = event.code;
        match (self.page, key) {
            (Page::Colors, _) => self.colors_key(key),
            (Page::Hex, _) => self.hex_key(key),
            (Page::Palette, _) => self.palette_key(key),
            (Page::Gradient | Page::Numbers, Key::Esc) => self.go(Page::Overrides),
            (Page::Gradient, Key::Down | Key::Up) => {
                step(&mut self.index, gradient_names().len(), key == Key::Down)
            }
            (Page::Gradient, Key::Enter) => {
                let name = &gradient_names()[self.index];
                if name.starts_with("Custom") {
                    self.style.entry.clear();
                    self.style.first = None;
                    self.style.gradient = true;
                    self.page = Page::Hex;
                } else {
                    self.draft["overrideForegroundColor"] = format!("gradient:{name}").into();
                    self.go(Page::Overrides);
                }
            }
            (Page::Numbers, Key::Down | Key::Up) => step(&mut self.index, 4, key == Key::Down),
            (Page::Numbers, Key::Right | Key::Left) => {
                let kind = TYPES[self.index];
                let values = if kind == "speed" {
                    &["precise", "compact"][..]
                } else {
                    &["precise", "compact", "whole"][..]
                };
                let mut i = values
                    .iter()
                    .position(|s| self.draft["numberFormat"][kind]["style"] == *s)
                    .unwrap_or_default();
                step(&mut i, values.len(), key == Key::Right);
                self.draft["numberFormat"][kind]["style"] = json!(values[i]);
            }
            (Page::Powerline | Page::FontHelp | Page::Themes | Page::Shapes, _) => {
                self.power_key(key)
            }
            (_, Key::Esc) => self.go(Page::Main),
            (Page::Width, Key::Up | Key::Down) => step(&mut self.index, 3, key == Key::Down),
            (Page::Width, Key::Enter) if self.index == 2 => {
                self.prompt = Some(Prompt::new(
                    Field::Threshold,
                    self.draft["compactThreshold"].to_string(),
                ))
            }
            (Page::Width, Key::Enter) => self.draft["flexMode"] = MODES[self.index].into(),
            (Page::Overrides, Key::Char(ch)) => {
                let power = self.draft["powerline"]["enabled"] == true;
                match ch {
                    'o' => toggle(&mut self.draft, "globalBold"),
                    'm' => toggle(&mut self.draft, "minimalistMode"),
                    'i' if !power => toggle(&mut self.draft, "inheritSeparatorColors"),
                    'd' => {
                        let next = match self.draft["defaultPaddingSide"].as_str() {
                            Some("both") => "left",
                            Some("left") => "right",
                            _ => "both",
                        };
                        self.draft["defaultPaddingSide"] = next.into();
                    }
                    'f' => cycle_color(&mut self.draft, "overrideForegroundColor", true, "none"),
                    'b' if !power => {
                        cycle_color(&mut self.draft, "overrideBackgroundColor", true, "none")
                    }
                    'x' | 'c' => {
                        self.draft.as_object_mut().unwrap().remove(if ch == 'x' {
                            "overrideForegroundColor"
                        } else {
                            "overrideBackgroundColor"
                        });
                    }
                    'p' | 's' if ch == 'p' || !power => {
                        let (field, k) = if ch == 'p' {
                            (Field::Padding, "defaultPadding")
                        } else {
                            (Field::Separator, "defaultSeparator")
                        };
                        self.prompt = Some(Prompt::new(
                            field,
                            self.draft[k].as_str().unwrap_or("").to_string(),
                        ));
                    }
                    'g' => self.go(Page::Gradient),
                    'n' => self.go(Page::Numbers),
                    _ => {}
                }
            }
            _ => {}
        }
    }
    pub(super) fn set_spacing(&mut self, field: Field, value: &str) {
        let key = if field == Field::Padding {
            "defaultPadding"
        } else {
            "defaultSeparator"
        };
        if value.is_empty() {
            self.draft.as_object_mut().unwrap().remove(key);
        } else if field == Field::Separator
            && self.draft["lines"]
                .as_array()
                .unwrap()
                .iter()
                .flat_map(|r| r.as_array().unwrap())
                .any(|w| w["type"] == "separator")
        {
            self.style.entry = value.into();
            self.ask(Confirm::ManualSeparators);
        } else {
            self.draft[key] = json!(value);
        }
    }
}
