//! Terminal editor. A session owns a draft, separate from the last saved layout.
//! Preview always renders sample facts and never executes commands.
mod files;
mod input;
mod modifiers;
mod powerline;
mod style;
mod widgets;
use crate::{management, settings};
use crossterm::{
    cursor::{Hide, MoveTo, Show},
    event::{
        self, DisableBracketedPaste, EnableBracketedPaste, Event, KeyCode as Key, KeyEvent,
        KeyModifiers,
    },
    execute,
    terminal::{self, Clear, ClearType, EnterAlternateScreen, LeaveAlternateScreen},
};
use input::{Field, Prompt};
use serde_json::{Value, json};
use std::{
    io::{self, Write},
    path::PathBuf,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const MENU: [(&str, &str); 9] = [
    (
        "Lines",
        "Edit up to three status-line rows and their widgets.",
    ),
    (
        "Colors",
        "Set widget foreground, background, bold, and dim styling.",
    ),
    (
        "Powerline",
        "Toggle Powerline rendering and its existing themes.",
    ),
    (
        "Global Overrides",
        "Set padding, separators, and global display overrides.",
    ),
    (
        "Terminal Width",
        "Set how much of the row's width the footer uses.",
    ),
    (
        "Export",
        "Write the current in-memory configuration to a JSON file.",
    ),
    (
        "Import",
        "Replace the in-memory configuration from a valid JSON file.",
    ),
    (
        "Save & Exit",
        "Atomically save the current configuration, then exit.",
    ),
    (
        "Exit Without Saving",
        "Discard this TUI session without writing settings.json.",
    ),
];

struct Terminal;
impl Drop for Terminal {
    fn drop(&mut self) {
        let _ = execute!(
            io::stdout(),
            Show,
            DisableBracketedPaste,
            LeaveAlternateScreen
        );
        let _ = terminal::disable_raw_mode();
    }
}

static STOP: AtomicBool = AtomicBool::new(false);
fn session() -> Result<()> {
    ctrlc::set_handler(|| STOP.store(true, Ordering::Relaxed))?;
    let mut editor = Editor::load()?;
    terminal::enable_raw_mode()?;
    let _guard = Terminal;
    let mut out = io::stdout();
    execute!(out, EnterAlternateScreen, EnableBracketedPaste, Hide)?;
    while !editor.exit && !STOP.load(Ordering::Relaxed) {
        let (width, height) = terminal::size()?;
        let frame = editor.frame(width, height);
        let mut bytes = vec![];
        execute!(bytes, MoveTo(0, 0), Clear(ClearType::All))?;
        for (i, row) in frame.iter().take(height as usize).enumerate() {
            execute!(bytes, MoveTo(0, i as u16))?;
            write!(bytes, "{row}\x1b[0m")?;
        }
        out.write_all(&bytes)?;
        out.flush()?;
        while !event::poll(Duration::from_millis(100))? {
            if STOP.load(Ordering::Relaxed) {
                return Ok(());
            }
        }
        match event::read()? {
            // A resize can reach the terminal before its event reaches our queue.
            Event::Key(key)
                if editor.confirm == Some(Confirm::Import)
                    && key.code == Key::Enter
                    && terminal::size()? != (width, height) =>
            {
                continue;
            }
            Event::Key(key) if key.kind != event::KeyEventKind::Release => editor.key(key),
            Event::Paste(text) => editor.paste(&text),
            _ => {}
        }
    }
    Ok(())
}

pub(super) fn run() -> i32 {
    match session() {
        Ok(()) => 0,
        Err(error) => {
            eprintln!("cxstatusline: {error}");
            1
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Page {
    Main,
    Lines,
    Items,
    ColorLines,
    Colors,
    Powerline,
    FontHelp,
    Overrides,
    Width,
    Picker,
    Hide,
    Symbols,
    Locale,
    Zone,
    Numbers,
    Palette,
    Hex,
    Gradient,
    Shapes,
    Themes,
}
#[derive(Clone, Copy, PartialEq)]
enum Confirm {
    Save,
    Discard,
    Delete,
    Clear,
    Replace,
    Import,
    Fonts,
    ClearStyles,
    ManualSeparators,
    EnablePowerline,
    Customize,
}

struct Editor {
    file: PathBuf,
    target: PathBuf,
    saved: Vec<u8>,
    warning_start: usize,
    warning_size: (u16, u16),
    warning_next: Option<usize>,
    draft: Value,
    original: Value,
    page: Page,
    index: usize,
    line: usize,
    widget: usize,
    moving: bool,
    exit: bool,
    notice: String,
    confirm: Option<Confirm>,
    no: bool,
    prompt: Option<Prompt>,
    picker: widgets::Picker,
    imported: Option<Value>,
    warnings: Vec<String>,
    style: style::State,
}

fn plain(text: &str) -> String {
    text.chars()
        .flat_map(|ch| {
            if ch.is_control() {
                format!("\\u{:04x}", ch as u32)
            } else {
                ch.to_string()
            }
            .chars()
            .collect::<Vec<_>>()
        })
        .collect()
}
fn step(value: &mut usize, n: usize, forward: bool) {
    if n > 0 {
        *value = (*value + if forward { 1 } else { n - 1 }) % n;
    }
}
fn toggle(obj: &mut Value, key: &str) {
    obj[key] = json!(obj[key] != true);
}
fn enabled(value: &Value) -> &'static str {
    if value == true { "Enabled" } else { "Disabled" }
}

impl Editor {
    fn row(&self) -> &[Value] {
        self.draft["lines"][self.line].as_array().unwrap()
    }
    fn row_mut(&mut self) -> &mut Vec<Value> {
        self.draft["lines"][self.line].as_array_mut().unwrap()
    }
    fn item(&self) -> &Value {
        &self.draft["lines"][self.line][self.widget]
    }
    fn item_mut(&mut self) -> &mut Value {
        &mut self.draft["lines"][self.line][self.widget]
    }
    fn go(&mut self, page: Page) {
        if page == Page::Main {
            // Ctrl+S can leave a nested picker without going through its Esc handler.
            self.style = style::State::default();
        }
        self.page = page;
        self.moving = false;
        self.index = 0;
        self.prompt = None;
        self.confirm = None;
    }
    fn ask(&mut self, question: Confirm) {
        self.confirm = Some(question);
        self.no = false;
    }
    fn changed(&self) -> bool {
        self.original != self.draft
    }

    fn frame(&mut self, width: u16, height: u16) -> Vec<String> {
        let mut out = vec![
            format!(
                "\x1b[1;36mcxstatusline Configuration | v{}\x1b[0m",
                env!("CXSTATUSLINE_VERSION")
            ),
            String::new(),
        ];
        let preview = self.preview();
        let preview = if self.confirm == Some(Confirm::Import) {
            self.imported.as_ref().unwrap_or(&preview)
        } else {
            &preview
        };
        if self.confirm == Some(Confirm::Import) {
            out.push("Import Preview".into());
            if self.warning_size != (width, height) {
                self.warning_size = (width, height);
                self.warning_start = 0;
            }
            if width < 2 || height < 5 {
                self.warning_next = Some(0);
                return vec!["Enlarge terminal to review import".into()];
            }
            let rows = self.warning_rows(width);
            let available = (height as usize).saturating_sub(out.len() + 8).max(1);
            let start = self.warning_start.min(rows.len().saturating_sub(1));
            let end = (start + available).min(rows.len());
            self.warning_next = (end < rows.len()).then_some(end);
            if end < rows.len() || start > 0 {
                out.clear();
                out.push(format!(
                    "Import Preview — review warnings ({end}/{})",
                    rows.len()
                ));
                out.extend_from_slice(&rows[start..end]);
                if end < rows.len() {
                    out.push("Enter for more   Esc cancel".into());
                    return out;
                }
            } else {
                out.extend(rows);
            }
        }
        if self.confirm != Some(Confirm::Import) && height >= 14 {
            out.push("\x1b[2m> Preview\x1b[22m".into());
        }
        out.extend(management::import::preview_width(preview, width));
        if let Some(confirm) = self.confirm {
            out.push(self.question(confirm));
            self.list(
                &mut out,
                vec!["Yes".into(), "No".into()],
                usize::from(self.no),
                height,
            );
        } else if let Some(prompt) = &self.prompt {
            out.extend(prompt.frame());
        } else {
            out.push(String::new());
            match self.page {
                Page::Main => {
                    out.push(format!(
                        "Main Menu{}",
                        if self.changed() {
                            " (unsaved changes)"
                        } else {
                            ""
                        }
                    ));
                    let grouped = height as usize >= out.len() + MENU.len() + 7;
                    let start = out.len();
                    self.list(
                        &mut out,
                        MENU.iter().map(|(label, _)| label.to_string()).collect(),
                        self.index,
                        height,
                    );
                    if grouped {
                        out.insert(start + 8, String::new());
                        out.insert(start + 6, String::new());
                        out.push(String::new());
                    }
                    out.push(format!("\x1b[2m{}\x1b[22m", MENU[self.index].1));
                }
                Page::Lines | Page::ColorLines => {
                    out.push(
                        if self.page == Page::Lines {
                            "Edit Lines"
                        } else {
                            "Edit Colors"
                        }
                        .into(),
                    );
                    let mut rows: Vec<_> = self.draft["lines"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .enumerate()
                        .map(|(i, row)| {
                            let count = row.as_array().unwrap().len();
                            let detail = match count {
                                0 => "empty".into(),
                                1 => "1 widget".into(),
                                n => format!("{n} widgets"),
                            };
                            format!("Line {} ({detail})", i + 1)
                        })
                        .collect();
                    rows.push("← Back".into());
                    self.list(&mut out, rows, self.index, height);
                    if self.moving {
                        out.push("[MOVE MODE]  ↑ ↓ move, Enter finish".into())
                    } else if self.page == Page::Lines {
                        out.push("Enter to edit; (a)dd, (d)elete, (m)ove, Escape to go back".into())
                    }
                }
                Page::Items
                | Page::Picker
                | Page::Hide
                | Page::Locale
                | Page::Zone
                | Page::Symbols => self.widget_frame(&mut out, height),
                _ => self.style_frame(&mut out, height),
            }
        }
        out.push(String::new());
        if !self.notice.is_empty() {
            out.push(plain(&self.notice));
        }
        out.push("Ctrl+S save   Ctrl+C exit".into());
        out
    }

    fn list(&self, out: &mut Vec<String>, labels: Vec<String>, at: usize, height: u16) {
        let window = (height as usize).saturating_sub(out.len() + 6).max(2);
        let start = at
            .saturating_sub(window / 2)
            .min(labels.len().saturating_sub(window));
        out.push(String::new());
        if start > 0 {
            out.push(format!("↑ {start} more"));
        }
        for (i, label) in labels.iter().enumerate().skip(start).take(window) {
            let marker = if i != at {
                " "
            } else if self.moving {
                "◆"
            } else {
                "▶"
            };
            out.push(format!("{marker}  {}", plain(label)));
        }
        if labels.len() > start + window {
            out.push(format!("↓ {} more", labels.len() - start - window));
        }
    }

    fn key(&mut self, key: KeyEvent) {
        self.notice.clear();
        if key.modifiers.contains(KeyModifiers::CONTROL) {
            match key.code {
                Key::Char('c') => {
                    self.exit = true;
                    return;
                }
                Key::Char('s') if self.confirm.is_none() => {
                    self.save(false);
                    return;
                }
                _ => {}
            }
        }
        if let Some(confirm) = self.confirm {
            self.confirm_key(confirm, key.code);
            return;
        }
        if self.prompt.is_some() {
            self.input_key(key);
            return;
        }
        match self.page {
            Page::Main => match key.code {
                Key::Up | Key::Down => step(&mut self.index, MENU.len(), key.code == Key::Down),
                Key::Enter => match self.index {
                    0 => self.go(Page::Lines),
                    1 => self.go(Page::ColorLines),
                    2 => self.go(Page::Powerline),
                    3 => self.go(Page::Overrides),
                    4 => self.open_width(),
                    5 => {
                        self.prompt = Some(Prompt::new(
                            Field::Export,
                            format!("{}.export.json", self.file.display()),
                        ))
                    }
                    6 => self.prompt = Some(Prompt::new(Field::Import, String::new())),
                    7 => self.ask(Confirm::Save),
                    _ => self.ask(Confirm::Discard),
                },
                _ => {}
            },
            Page::Lines | Page::ColorLines => self.line_key(key.code),
            Page::Items | Page::Picker | Page::Hide | Page::Locale | Page::Zone | Page::Symbols => {
                self.widget_key(key)
            }
            _ => self.style_key(key),
        }
    }
    fn line_key(&mut self, key: Key) {
        let editable = self.page == Page::Lines;
        let rows = self.draft["lines"].as_array_mut().unwrap();
        let n = rows.len();
        let index = self.index;
        if matches!(key, Key::Down | Key::Up) {
            step(
                &mut self.index,
                n + usize::from(!self.moving),
                key == Key::Down,
            );
            if self.moving {
                rows.swap(index, self.index);
            }
        } else if self.moving {
            if matches!(key, Key::Enter | Key::Esc) {
                self.moving = false;
            }
        } else if key == Key::Esc || key == Key::Enter && index == n {
            self.go(Page::Main);
        } else if key == Key::Enter {
            self.line = index;
            self.widget = 0;
            self.go(if editable { Page::Items } else { Page::Colors });
        } else if editable {
            match key {
                Key::Char('a') if n < 3 => {
                    rows.push(json!([]));
                    self.index = n;
                }
                Key::Char('a') => self.notice = "Maximum of 3 lines".into(),
                Key::Char('d') if n > 1 && index < n => self.ask(Confirm::Delete),
                Key::Char('m') if n > 1 && index < n => self.moving = true,
                _ => {}
            }
        }
    }
}
