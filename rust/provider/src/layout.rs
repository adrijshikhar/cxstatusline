//! Widget layout and ANSI styling shared by footer rows.
mod colors;
mod gradient;
mod powerline;
use crate::{
    text,
    tree::{self, FLEX},
};
use gradient::Gradient;
use serde_json::Value;
use unicode_segmentation::UnicodeSegmentation;
use unicode_width::UnicodeWidthStr;

pub struct Rendered {
    pub text: String,
    pub default_color: &'static str,
    pub styled: bool,
    pub link: Option<String>,
}

pub fn color_code(color: &str, level: u64) -> String {
    colors::code(color, level, false)
}

fn visible(text: &str) -> String {
    // All text here is already sanitized. Remove SGR only, preserving internal
    // layout markers so byte offsets in fit() still match the source.
    let mut parts = text.split("\x1b[");
    let mut result = parts.next().unwrap_or_default().to_owned();
    for part in parts {
        if let Some((_, suffix)) = part.split_once('m') {
            result.push_str(suffix);
        }
    }
    result
}

fn columns(text: &str) -> usize {
    visible(text).replace(['\x02', '\x03'], "").width()
}

fn option(value: &Value) -> Option<&str> {
    value.as_str().filter(|v| !v.is_empty() && *v != "none")
}

fn separator(raw: &str) -> String {
    match raw {
        "|" => " | ".into(),
        "," => ", ".into(),
        "-" => " - ".into(),
        _ => raw.chars().filter(|c| !c.is_control()).collect(),
    }
}

struct Element<'a> {
    item: &'a Value,
    text: String,
    color: &'a str,
    link: Option<&'a str>,
    styled: bool,
    merge: bool,
}

impl Element<'_> {
    fn flex(&self) -> bool {
        self.item["type"] == "flex-separator"
    }
    fn separator(&self) -> bool {
        self.item["type"] == "separator"
    }
    fn merged(&self) -> bool {
        self.merge
    }
}

fn prepare<'a>(
    settings: &'a Value,
    lines: &'a [Vec<Rendered>],
    provider: bool,
) -> Vec<Vec<Element<'a>>> {
    lines
        .iter()
        .enumerate()
        .map(|(i, line)| {
            let mut elements: Vec<Element> = vec![];
            let mut skipped = false;
            let mut suppress_run = false;
            for (j, widget) in line.iter().enumerate() {
                let item = &settings["lines"][i][j];
                let mut text = String::new();
                let mut color = item["color"].as_str().unwrap_or(widget.default_color);
                match item["type"].as_str() {
                    Some("separator") => {
                        // Adjacent separators are intentional. Across hidden widgets only the
                        // first visible run wins, unless it is entirely spacing.
                        if skipped {
                            suppress_run = elements
                                .iter()
                                .rev()
                                .take_while(|e| e.separator())
                                .any(|e| !e.text.trim().is_empty())
                                || elements.last().is_some_and(Element::merged);
                            if !suppress_run {
                                while elements.last().is_some_and(Element::separator) {
                                    elements.pop();
                                }
                            }
                        }
                        skipped = false;
                        if suppress_run || elements.last().is_none_or(Element::flex) {
                            continue;
                        }
                        text = separator(
                            item["character"]
                                .as_str()
                                .or(settings["defaultSeparator"].as_str())
                                .unwrap_or("|"),
                        );
                        color = item["color"].as_str().unwrap_or("brightBlack");
                    }
                    Some("flex-separator") => text.push(FLEX),
                    _ => {
                        let effort = item["type"] == "thinking-effort";
                        text::sanitize(&mut text, &widget.text, widget.styled || effort, false);
                        if effort
                            && (option(&settings["overrideForegroundColor"]).is_some()
                                || color.starts_with("gradient:"))
                        {
                            text = visible(&text);
                        }
                        if !provider && widget.link.is_some() && !text.is_empty() {
                            text.insert(0, '\x02');
                            text.push('\x03');
                        }
                        if text.is_empty() {
                            skipped = true;
                            if item["merge"] != true
                                && item["merge"] != "no-padding"
                                && let Some(last) = elements.last_mut()
                            {
                                last.merge = false;
                            }
                            continue;
                        }
                    }
                }
                skipped = false;
                suppress_run = false;
                elements.push(Element {
                    item,
                    text,
                    color,
                    link: widget.link.as_deref(),
                    styled: widget.styled,
                    merge: item["merge"] == true || item["merge"] == "no-padding",
                });
            }
            while elements.last().is_some_and(Element::separator) {
                elements.pop();
            }
            elements
        })
        .collect()
}

// Sanitize the finished row before inserting trusted directory URLs. Widget input
// was stripped of markers before layout. Only visible elements have link slots.
fn terminal_line(text: &str, row: &[Element]) -> String {
    let mut urls = row.iter().filter_map(|e| e.link);
    let mut out = String::new();
    let close = "\x1b]8;;\x1b\\";
    let mut open = false;
    for chunk in text.split_inclusive(['\x02', '\x03']) {
        text::sanitize(&mut out, chunk, true, false);
        if chunk.ends_with('\x02') {
            if let Some(url) = urls.next()
                && !url.chars().any(char::is_control)
            {
                out.push_str(&format!("\x1b]8;;{url}\x1b\\"));
                open = true;
            }
        } else if chunk.ends_with('\x03') && open {
            out.push_str(close);
            open = false;
        }
    }
    // A clipped row can lose its closing marker.
    if open {
        out.push_str(close);
    }
    out
}

fn restore_color<'a>(
    text: &'a str,
    item: &Value,
    fg: &str,
    level: u64,
) -> std::borrow::Cow<'a, str> {
    if item["type"] == "thinking-effort" && text.contains("\x1b[39m") {
        let code = color_code(fg, level);
        if !code.is_empty() {
            return text.replace("\x1b[39m", &code).into();
        }
    }
    text.into()
}

fn paint(text: &str, style: &Value, fg: &str, bg: &str, level: u64, settings: &Value) -> String {
    if level == 0 {
        return visible(text);
    }
    let mut out = String::new();
    if style["bold"] == true || settings["globalBold"] == true {
        out.push_str("\x1b[1m")
    }
    if style["dim"] == true {
        out.push_str("\x1b[2m")
    }
    let bg_code = colors::code(bg, level, true);
    out.push_str(&bg_code);
    if let Some(gradient) = Gradient::parse(fg, level) {
        out.push_str(&gradient.widget(text));
        out.push_str("\x1b[39m");
    } else {
        let fg_code = color_code(fg, level);
        out.push_str(&fg_code);
        if style["dim"] == "parens"
            && let Some(start) = text.find('(')
            && let Some(end) = text.rfind(')').filter(|end| *end > start)
        {
            out.push_str(&text[..start]);
            out.push_str("\x1b[2m");
            out.push_str(&text[start..=end]);
            out.push_str("\x1b[22m");
            out.push_str(&text[end + 1..]);
        } else {
            out.push_str(text);
        }
        if !fg_code.is_empty() {
            out.push_str("\x1b[39m");
        }
    }
    if !bg_code.is_empty() {
        out.push_str("\x1b[49m");
    }
    if style["bold"] == true || settings["globalBold"] == true || style["dim"] == true {
        out.push_str("\x1b[22m");
    }
    out
}

fn standard(settings: &Value, row: &[Element], level: u64) -> String {
    let padding: String = settings["defaultPadding"]
        .as_str()
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control())
        .collect();
    let side = &settings["defaultPaddingSide"];
    let sep = separator(settings["defaultSeparator"].as_str().unwrap_or(""));
    let foreground =
        option(&settings["overrideForegroundColor"]).filter(|s| !s.starts_with("gradient:"));
    let background = option(&settings["overrideBackgroundColor"]);
    let mut out = String::new();
    for (i, e) in row.iter().enumerate() {
        if e.flex() {
            out.push(FLEX);
            continue;
        }
        let prev = i.checked_sub(1).map(|n| &row[n]).filter(|p| !p.flex());
        let next = row.get(i + 1).filter(|n| !n.flex() && !n.separator());
        let inherit = prev.filter(|_| settings["inheritSeparatorColors"] == true);
        if prev.is_some_and(|p| !p.merged()) && !sep.is_empty() {
            let style = inherit.map_or(&Value::Null, |p| p.item);
            out.push_str(&paint(
                &sep,
                style,
                foreground.or(inherit.map(|p| p.color)).unwrap_or(""),
                background
                    .or(style["backgroundColor"].as_str())
                    .unwrap_or(""),
                level,
                settings,
            ));
        }
        let style =
            if e.separator() && e.item["color"].is_null() && e.item["backgroundColor"].is_null() {
                inherit.unwrap_or(e)
            } else {
                e
            };
        let bg = background
            .or(style.item["backgroundColor"].as_str())
            .unwrap_or("");
        let styled = e.styled && foreground.is_none();
        let fg = if styled {
            ""
        } else {
            foreground.unwrap_or(style.color)
        };
        let pad = if e.separator() || padding.is_empty() {
            String::new()
        } else if level > 0 && bg.is_empty() && foreground.is_none() {
            format!("\x1b[0m{padding}\x1b[0m")
        } else {
            paint(
                &padding,
                &Value::Null,
                foreground.unwrap_or(""),
                bg,
                level,
                settings,
            )
        };
        if side != "right" && !prev.is_some_and(|p| p.item["merge"] == "no-padding") {
            out.push_str(&pad)
        }
        let clean;
        let text = if e.styled && !styled {
            clean = visible(&e.text);
            clean.as_str()
        } else {
            &e.text
        };
        out.push_str(&paint(
            &restore_color(text, e.item, fg, level),
            style.item,
            fg,
            bg,
            level,
            settings,
        ));
        if styled && level > 0 {
            out.push_str("\x1b[0m");
        }
        if side != "left" && !(e.item["merge"] == "no-padding" && next.is_some()) {
            out.push_str(&pad)
        }
    }
    out
}

/// Measure graphemes before walking the ANSI bytes so a color change cannot split a cluster.
fn fit(input: String, width: usize, expand: bool) -> String {
    let plain = visible(&input);
    let columns = plain.replace([FLEX, '\x02', '\x03'], "").width();
    if columns <= width {
        let gaps = plain.matches(FLEX).count();
        if expand && gaps > 0 {
            let extra = width - columns;
            let mut text = String::new();
            for (i, part) in input.split(FLEX).enumerate() {
                if i != 0 {
                    text.push_str(&" ".repeat(extra / gaps + usize::from(i <= extra % gaps)));
                }
                text.push_str(part);
            }
            return text;
        }
        return input;
    }
    if width <= 3 {
        return ".".repeat(width);
    }
    let mut budget = width - 3;
    let mut keep = 0;
    for g in plain.graphemes(true) {
        let size = if matches!(g, "\x01" | "\x02" | "\x03") {
            0
        } else {
            g.width()
        };
        if size > budget {
            break;
        }
        budget -= size;
        keep += g.len();
    }
    let mut out = String::new();
    for (i, part) in input.split("\x1b[").enumerate() {
        let text = if i == 0 {
            part
        } else if let Some((params, text)) = part.split_once('m') {
            out.push_str("\x1b[");
            out.push_str(params);
            out.push('m');
            text
        } else {
            continue;
        };
        out.push_str(&text[..keep.min(text.len())]);
        if keep < text.len() {
            break;
        }
        keep -= text.len();
    }
    if expand {
        out.retain(|ch| ch != FLEX)
    }
    out.push_str("...");
    out
}

pub fn tree(
    settings: &Value,
    lines: &[Vec<Rendered>],
    width: Option<usize>,
    context_used: Option<f64>,
) -> Value {
    tree::to_tree(&ansi(settings, lines, width, context_used, true))
}
pub(crate) fn ansi(
    settings: &Value,
    lines: &[Vec<Rendered>],
    width: Option<usize>,
    context_used: Option<f64>,
    provider: bool,
) -> Vec<String> {
    let level = settings["colorLevel"].as_u64().unwrap_or(2);
    let elements = prepare(settings, lines, provider);
    let mut rows = vec![];
    let powerline = settings["powerline"]["enabled"] == true;
    let output = if powerline {
        powerline::lines(settings, &elements, level)
    } else {
        elements
            .iter()
            .map(|row| standard(settings, row, level))
            .collect()
    };
    let gradient = Gradient::parse(
        settings["overrideForegroundColor"].as_str().unwrap_or(""),
        level,
    );
    let mode = &settings["flexMode"];
    let compact = mode == "full-minus-40"
        || (mode == "full-until-compact"
            && context_used.unwrap_or(0.0)
                >= settings["compactThreshold"].as_f64().unwrap_or(60.0) / 100.0);
    for (mut text, row) in output.into_iter().zip(&elements) {
        if let Some(cols) = width.filter(|cols| *cols > 0) {
            text = fit(
                text,
                cols.saturating_sub(if compact { 40 } else { 6 }),
                !provider || mode != "full",
            );
        }
        if !powerline && let Some(gradient) = &gradient {
            let width = columns(&text);
            text = gradient.line(&text, &mut 0, width);
            text.push_str("\x1b[39m");
        }
        if !visible(&text)
            .replace([FLEX, '\x02', '\x03'], "")
            .trim()
            .is_empty()
        {
            if level > 0 {
                text.insert_str(0, "\x1b[0m");
            }
            rows.push(if provider {
                text
            } else {
                terminal_line(&text, row)
            })
        }
    }
    if rows.is_empty() {
        rows.push("codex".into())
    }
    rows
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn terminal_links_are_balanced_after_clipping_and_absent_in_provider() {
        let lines = vec![vec![Rendered {
            text: "🤝abcdefgh".to_owned(),
            default_color: "blue",
            styled: false,
            link: Some("file:///dir".to_owned()),
        }]];
        for level in [0, 2] {
            let settings = json!({"colorLevel":level,"lines":[[{"type":"current-working-dir"}]]});
            let cli = ansi(&settings, &lines, Some(11), None, false);
            assert!(cli[0].contains("\x1b]8;;file:///dir\x1b\\🤝..."));
            assert!(cli[0].ends_with("\x1b]8;;\x1b\\"));
            let provider = ansi(&settings, &lines, Some(11), None, true);
            assert!(!provider[0].contains("\x1b]"));
            assert_eq!(visible(&provider[0]), "🤝...");
        }
    }

    fn draw(chars: &[&str]) -> String {
        let mut items = vec![];
        let mut line = vec![];
        for &ch in chars {
            let separator = matches!(ch, " " | "•" | "|");
            items.push(if separator {
                json!({"type":"separator","character":ch})
            } else {
                json!({"type":"custom-text"})
            });
            line.push(Rendered {
                text: if separator { "".into() } else { ch.into() },
                default_color: "cyan",
                styled: false,
                link: None,
            });
        }
        let settings = json!({"lines":[items]});
        visible(&standard(
            &settings,
            &prepare(&settings, &[line], true)[0],
            2,
        ))
    }

    #[test]
    fn intentional_separator_runs_and_hidden_widgets() {
        assert_eq!(draw(&["A", "|", "|", "B"]), "A |  | B");
        assert_eq!(draw(&["A", " ", "•", " ", "B"]), "A • B");
        assert_eq!(draw(&["A", " ", "•", " ", "", "|", "C"]), "A • C");
        assert_eq!(draw(&["A", " ", " ", "", " ", "|", "C"]), "A  | C");
        assert_eq!(draw(&["", "|", "A", "|", "", "|", "B", "|", ""]), "A | B");
    }

    #[test]
    fn width_counts_graphemes_and_distributes_remaining_space() {
        assert_eq!(fit("x\x01y\x01z".into(), 8, true), "x   y  z");
        assert_eq!(
            visible(&fit("🤝e\x1b[31m\u{301}abcd".into(), 6, false)),
            "🤝e\u{301}..."
        );
        assert_eq!(fit("hello".into(), 2, true), "..");
    }
}
