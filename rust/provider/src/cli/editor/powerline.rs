use super::*;

const CAN_INSTALL_FONTS: bool = cfg!(any(target_os = "linux", target_os = "macos"));
const FONTS_URL: &str = "https://github.com/powerline/fonts";

const THEMES: [(&str, &str, &str); 11] = [
    (
        "custom",
        "Custom",
        "Uses individual widget background colors",
    ),
    ("nord", "Nord", "Arctic, north-bluish color palette"),
    (
        "nord-aurora",
        "Nord Aurora",
        "Nord theme with aurora colors",
    ),
    ("monokai", "Monokai", "Dark background with vibrant colors"),
    ("solarized", "Solarized", "Precision colors for readability"),
    ("minimal", "Minimal", "Clean monochrome theme"),
    ("dracula", "Dracula", "Dark theme with purple accents"),
    ("catppuccin", "Catppuccin", "Soothing pastel theme"),
    ("gruvbox", "Gruvbox", "Retro groove color scheme"),
    ("onedark", "One Dark", "Atom-inspired dark theme"),
    (
        "tokyonight",
        "Tokyo Night",
        "Clean, dark theme inspired by Tokyo nightlife",
    ),
];
const PARTS: [(&str, &str); 3] = [
    ("separators", "Separator"),
    ("startCaps", "Start Cap"),
    ("endCaps", "End Cap"),
];
const SHAPES: [[(&str, &str); 4]; 3] = [
    [
        ("", "Triangle Right"),
        ("", "Triangle Left"),
        ("", "Round Right"),
        ("", "Round Left"),
    ],
    [
        ("", "Triangle"),
        ("", "Round"),
        ("", "Lower Triangle"),
        ("", "Diagonal"),
    ],
    [
        ("", "Triangle"),
        ("", "Round"),
        ("", "Lower Triangle"),
        ("", "Diagonal"),
    ],
];
fn describe(part: usize, s: &str) -> String {
    let desc = SHAPES[part]
        .iter()
        .find(|p| p.0 == s)
        .map(|p| p.1.to_owned())
        .unwrap_or_else(|| {
            format!(
                "Custom (U+{:04X})",
                s.chars().next().unwrap_or_default() as u32
            )
        });
    format!("{s} - {desc}")
}
impl Editor {
    pub(super) fn preview_theme(&self, next: &mut Value) {
        next["powerline"]["theme"] = THEMES[self.index].0.into();
    }
    fn current_theme(&self) -> usize {
        THEMES
            .iter()
            .position(|t| self.draft["powerline"]["theme"] == t.0)
            .unwrap_or_default()
    }
    pub(super) fn power_frame(&self, out: &mut Vec<String>, height: u16) {
        let p = &self.draft["powerline"];
        match self.page {
            Page::FontHelp => {
                out.push("Manual Powerline font setup".into());
                out.push(format!("1. Download a .ttf file from {FONTS_URL}"));
                out.push("2. Open the file and select Install.".into());
                out.push("3. Restart your terminal and choose the font in its settings.".into());
                out.push("Esc back".into());
            }
            Page::Themes => {
                out.push("Powerline Theme Selection".into());
                out.push(THEMES[self.index].2.into());
                self.list(
                    out,
                    THEMES.iter().map(|t| t.1.to_owned()).collect(),
                    self.index,
                    height,
                );
                out.push("Enter select   (c) customize   Esc cancel".into());
            }
            Page::Shapes => {
                let part = self.style.part;
                let (field, title) = PARTS[part];
                out.push(format!("Powerline {title} Configuration"));
                let labels: Vec<_> = p[field]
                    .as_array()
                    .unwrap()
                    .iter()
                    .enumerate()
                    .map(|(i, x)| {
                        let inverted = if part == 0 && p["separatorInvertBackground"][i] == true {
                            " [Inverted]"
                        } else {
                            ""
                        };
                        format!(
                            "{}: {}{inverted}",
                            i + 1,
                            describe(part, x.as_str().unwrap_or_default())
                        )
                    })
                    .collect();
                if labels.is_empty() {
                    out.push("(none configured, press a to add)".into());
                }
                self.list(out, labels, self.index, height);
                if self.style.hex_shape {
                    out.push(format!("U+{}", self.style.entry));
                } else {
                    out.push(
                        "← → cycle, (a)dd, (i)nsert, (d)elete, (c)lear, (h)ex, Esc back".into(),
                    );
                    if part == 0 {
                        out.push("(t) toggle invert".into());
                    }
                }
            }
            _ => {
                out.push("Powerline Setup".into());
                out.push(format!("Powerline Mode: {} (t)", enabled(&p["enabled"])));
                if p["enabled"] == true {
                    out.push(format!(
                        "Align Widgets: {} (a)   Continue Theme: {} (c)",
                        enabled(&p["autoAlign"]),
                        enabled(&p["continueThemeAcrossLines"])
                    ));
                    let mut labels: Vec<_> = PARTS
                        .iter()
                        .enumerate()
                        .map(|(i, (key, name))| {
                            let desc = match p[*key].as_array().unwrap().as_slice() {
                                [] => "none".into(),
                                [v] => describe(i, v.as_str().unwrap_or_default()),
                                _ => "multiple".into(),
                            };
                            format!("{name} ({desc})")
                        })
                        .collect();
                    labels.push(format!("Themes ({})", THEMES[self.current_theme()].1));
                    self.list(out, labels, self.index, height);
                }
                let hint = if CAN_INSTALL_FONTS {
                    "(i) install Powerline fonts"
                } else {
                    "(i) manual Powerline font setup"
                };
                out.push(format!("{hint}   Esc back"));
            }
        }
    }
    pub(super) fn power_key(&mut self, key: Key) {
        match self.page {
            Page::FontHelp => {
                if key == Key::Esc {
                    self.page = Page::Powerline;
                }
            }
            Page::Shapes => self.shape_key(key),
            Page::Themes => match key {
                Key::Up | Key::Down => step(&mut self.index, THEMES.len(), key == Key::Down),
                Key::Enter | Key::Esc => {
                    if key == Key::Enter {
                        self.draft["powerline"]["theme"] = THEMES[self.index].0.into();
                    }
                    self.go(Page::Powerline);
                    self.index = 3;
                }
                Key::Char('c') if self.index != 0 => self.ask(Confirm::Customize),
                _ => (),
            },
            _ => match key {
                Key::Esc => self.go(Page::Main),
                Key::Char('i') if CAN_INSTALL_FONTS => self.ask(Confirm::Fonts),
                Key::Char('i') => self.page = Page::FontHelp,
                Key::Char('t') if self.draft["powerline"]["enabled"] == true => {
                    self.draft["powerline"]["enabled"] = json!(false);
                    self.index = 0;
                }
                Key::Char('t') => {
                    if self.draft["lines"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .flat_map(|r| r.as_array().unwrap())
                        .any(|w| w["type"] == "separator")
                    {
                        self.ask(Confirm::EnablePowerline)
                    } else {
                        self.enable_powerline()
                    }
                }
                _ if self.draft["powerline"]["enabled"] != true => (),
                Key::Char('a') => toggle(&mut self.draft["powerline"], "autoAlign"),
                Key::Char('c') => toggle(&mut self.draft["powerline"], "continueThemeAcrossLines"),
                Key::Up | Key::Down => step(&mut self.index, 4, key == Key::Down),
                Key::Enter if self.index == 3 => {
                    self.go(Page::Themes);
                    self.index = self.current_theme();
                }
                Key::Enter => {
                    self.style.part = self.index;
                    self.go(Page::Shapes);
                }
                _ => (),
            },
        }
    }
    fn shape_key(&mut self, key: Key) {
        let part = self.style.part;
        let shapes = &SHAPES[part];
        let config = &mut self.draft["powerline"];
        let items = config[PARTS[part].0].as_array_mut().unwrap();
        let i = self.index;
        if self.style.hex_shape {
            let Some(item) = items.get_mut(i) else {
                self.style.hex_shape = false;
                self.style.entry.clear();
                return;
            };
            match key {
                Key::Char(c) if c.is_ascii_hexdigit() && self.style.entry.len() < 6 => {
                    self.style.entry.push(c.to_ascii_uppercase())
                }
                Key::Backspace => {
                    self.style.entry.pop();
                }
                Key::Esc => {
                    self.style.hex_shape = false;
                    self.style.entry.clear();
                }
                Key::Enter => {
                    if let Some(c) = u32::from_str_radix(&self.style.entry, 16)
                        .ok()
                        .and_then(char::from_u32)
                        .filter(|c| !c.is_control())
                    {
                        *item = c.to_string().into();
                        self.style.hex_shape = false;
                        self.style.entry.clear();
                    } else {
                        self.notice = "Enter a valid Unicode character".into();
                    }
                }
                _ => (),
            }
            return;
        }
        let n = items.len();
        match key {
            Key::Esc => {
                self.go(Page::Powerline);
                self.index = part;
            }
            Key::Up | Key::Down => step(&mut self.index, n, key == Key::Down),
            Key::Char('a' | 'i') => {
                let at = i + usize::from(n > 0 && key == Key::Char('a'));
                items.insert(at, shapes[0].0.into());
                self.index = at;
                if part == 0 {
                    let flags = config["separatorInvertBackground"].as_array_mut().unwrap();
                    flags.resize(n, false.into());
                    flags.insert(at, false.into());
                }
            }
            Key::Char('c') => {
                items.clear();
                self.index = 0;
                if part == 0 {
                    items.push(shapes[0].0.into());
                    config["separatorInvertBackground"] = json!([false]);
                }
            }
            Key::Char('d') if n > usize::from(part == 0) => {
                items.remove(i);
                self.index = i.min(n.saturating_sub(2));
                if part == 0 {
                    let flags = config["separatorInvertBackground"].as_array_mut().unwrap();
                    flags.resize(n, false.into());
                    flags.remove(i);
                }
            }
            _ if n == 0 => (),
            Key::Char('h') => {
                self.style.entry.clear();
                self.style.hex_shape = true;
            }
            Key::Char('t') if part == 0 => {
                let flags = config["separatorInvertBackground"].as_array_mut().unwrap();
                flags.resize(n, false.into());
                flags[i] = json!(flags[i] != true);
            }
            Key::Left | Key::Right => {
                let mut choice = shapes
                    .iter()
                    .position(|shape| items[i] == shape.0)
                    .unwrap_or_default();
                step(&mut choice, shapes.len(), key == Key::Right);
                items[i] = shapes[choice].0.into();
                if part == 0 {
                    let flags = config["separatorInvertBackground"].as_array_mut().unwrap();
                    flags.resize(n, false.into());
                    flags[i] = json!(choice % 2 == 1);
                }
            }
            _ => (),
        }
    }
    pub(super) fn enable_powerline(&mut self) {
        self.draft["powerline"]["enabled"] = true.into();
        if self.draft["powerline"]["theme"].is_null() {
            self.draft["powerline"]["theme"] = "nord-aurora".into();
        }
        self.draft["defaultPadding"] = " ".into();
    }
    pub(super) fn customize(&mut self) {
        let themes: Value = serde_json::from_str(include_str!("../../layout/themes.json")).unwrap();
        let theme = &themes[THEMES[self.index].0]
            [self.draft["colorLevel"].as_u64().unwrap_or(2).clamp(1, 3) as usize - 1];
        let mut pos = 0;
        let across = self.draft["powerline"]["continueThemeAcrossLines"] == true;
        for row in self.draft["lines"].as_array_mut().unwrap() {
            if !across {
                pos = 0;
            }
            for item in row.as_array_mut().unwrap() {
                if item["type"] == "separator" || item["type"] == "flex-separator" {
                    continue;
                }
                for (field, colors) in [("color", "fg"), ("backgroundColor", "bg")] {
                    if let Some(palette) = theme[colors].as_array() {
                        item[field] = palette[pos % palette.len()].clone();
                    }
                }
                if item["merge"] != true && item["merge"] != "no-padding" {
                    pos += 1;
                }
            }
        }
        self.draft["powerline"]["theme"] = "custom".into();
        self.go(Page::Powerline);
        self.index = 3;
    }
    pub(super) fn font_install(&mut self) {
        self.notice = match install() {
            Ok(()) => {
                "Powerline fonts installed. Restart your terminal and select a Powerline font."
                    .into()
            }
            Err(e) => {
                format!("Could not install fonts: {e}. See {FONTS_URL}")
            }
        };
    }
}
fn install() -> Result<()> {
    use std::{process::Command, time::Instant};
    if !CAN_INSTALL_FONTS {
        return Err("Unsupported platform".into());
    }
    let folder = tempfile::Builder::new()
        .prefix("cxstatusline-powerline-fonts-")
        .tempdir()?;
    let git = crate::process::executable("git").ok_or("Git is required")?;
    let run = |mut cmd: Command| -> Result<()> {
        for (key, _) in std::env::vars_os() {
            let name = key.to_string_lossy();
            if name.starts_with("GIT_") && !name.starts_with("GIT_SSL_") {
                cmd.env_remove(key);
            }
        }
        cmd.env("GIT_TERMINAL_PROMPT", "0");
        if crate::process::run(cmd, None, &STOP, Instant::now() + Duration::from_secs(120))
            .is_some_and(|a| a.status == Some(0))
        {
            Ok(())
        } else {
            Err("installer failed".into())
        }
    };
    for args in [
        &["init", "-q"][..],
        &[
            "fetch",
            "-q",
            "--depth=1",
            "https://github.com/powerline/fonts.git",
            "a029626780dd4af32f15a3e708a5b00528c22f1d",
        ],
        &["checkout", "-q", "FETCH_HEAD"],
    ] {
        let mut cmd = Command::new(&git);
        cmd.current_dir(folder.path()).args(args);
        run(cmd)?;
    }
    if cfg!(target_os = "macos") {
        std::fs::create_dir_all(crate::home().ok_or("missing home")?.join("Library/Fonts"))?;
    }
    let mut cmd = Command::new("/bin/sh");
    cmd.arg(folder.path().join("install.sh"));
    run(cmd)
}
