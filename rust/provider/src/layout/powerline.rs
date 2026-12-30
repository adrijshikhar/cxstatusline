//! Theme and separator positions advance across rendered rows. Flex starts a new segment.
use super::{Element, colors, gradient::Gradient, option, visible};
use crate::tree::FLEX;
use serde_json::Value;
use std::sync::LazyLock;
use unicode_width::UnicodeWidthStr;

static THEMES: LazyLock<Value> =
    LazyLock::new(|| serde_json::from_str(include_str!("themes.json")).unwrap());

fn cycle(values: &Value, index: usize) -> &Value {
    values
        .as_array()
        .and_then(|v| v.get(index % v.len().max(1)))
        .unwrap_or(&Value::Null)
}

struct Block<'a> {
    text: String,
    fg: &'a str,
    bg: &'a str,
    item: &'a Value,
    merge: bool,
    column: usize,
    flex: usize,
}

#[derive(Default)]
struct Position {
    theme: usize,
    separator: usize,
    cap: usize,
}

fn blocks<'a>(
    settings: &'a Value,
    level: u64,
    row: &'a [Element],
    position: &mut Position,
) -> (usize, Vec<Block<'a>>) {
    let config = &settings["powerline"];
    let theme = &THEMES[config["theme"].as_str().unwrap_or("")][level.saturating_sub(1) as usize];
    if config["continueThemeAcrossLines"] != true {
        position.theme = 0
    }
    let padding: String = settings["defaultPadding"]
        .as_str()
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control())
        .collect();
    let side = &settings["defaultPaddingSide"];
    let mut blocks: Vec<Block> = vec![];
    let mut leading = 0;
    let mut column = 0;
    for (i, e) in row.iter().enumerate() {
        if e.flex() {
            if let Some(prev) = blocks.last_mut() {
                prev.flex += 1
            } else {
                leading += 1
            }
            continue;
        }
        if e.separator() {
            continue;
        }
        let merge = e.merged() && row.get(i + 1).is_some_and(|n| !n.flex() && !n.separator());
        let fg = option(&settings["overrideForegroundColor"])
            .filter(|c| !c.starts_with("gradient:"))
            .or(cycle(&theme["fg"], position.theme).as_str())
            .unwrap_or(e.color);
        let bg = cycle(&theme["bg"], position.theme)
            .as_str()
            .or(e.item["backgroundColor"].as_str())
            .unwrap_or("");
        let mut text = String::new();
        if side != "right"
            && !blocks
                .last()
                .is_some_and(|b| b.merge && b.item["merge"] == "no-padding")
        {
            text.push_str(&padding)
        }
        text.push_str(&e.text);
        if side != "left" && !(merge && e.item["merge"] == "no-padding") {
            text.push_str(&padding)
        }
        blocks.push(Block {
            text,
            fg: if e.styled { "" } else { fg },
            bg,
            item: e.item,
            merge,
            column,
            flex: 0,
        });
        if !merge {
            position.theme += 1;
            column += 1;
        }
    }
    (leading, blocks)
}

fn align(rows: &mut [(usize, Vec<Block>)]) {
    let mut widths = vec![];
    for (_, row) in rows.iter() {
        let mut size = 0;
        for b in row {
            if b.item["excludeFromAutoAlign"] == true {
                break;
            }
            size += visible(&b.text).width();
            if b.merge {
                continue;
            }
            if widths.len() <= b.column {
                widths.push(size)
            } else {
                widths[b.column] = size.max(widths[b.column])
            }
            size = 0;
        }
    }
    for (_, row) in rows {
        let mut size = 0;
        for b in row {
            if b.item["excludeFromAutoAlign"] == true {
                break;
            }
            size += visible(&b.text).width();
            if b.merge {
                continue;
            }
            b.text
                .push_str(&" ".repeat(widths[b.column].saturating_sub(size)));
            size = 0;
        }
    }
}

pub fn lines(settings: &Value, rows: &[Vec<Element>], level: u64) -> Vec<String> {
    let config = &settings["powerline"];
    let mut position = Position::default();
    let mut prepared: Vec<_> = rows
        .iter()
        .map(|r| blocks(settings, level, r, &mut position))
        .collect();
    if config["autoAlign"] == true {
        align(&mut prepared)
    }
    let gradient = Gradient::parse(
        settings["overrideForegroundColor"].as_str().unwrap_or(""),
        level,
    );
    let mut result = vec![];
    for (leading, row) in prepared {
        let mut out = FLEX.to_string().repeat(leading);
        let width = row.iter().map(|b| visible(&b.text).width()).sum();
        let mut column = 0;
        for (i, b) in row.iter().enumerate() {
            let mut edge = |value: &str, fg: &str, bg: &str| {
                let clean: String = value.chars().filter(|c| !c.is_control()).collect();
                if !clean.is_empty() {
                    let fg = colors::code(fg, level, false);
                    let bg = colors::code(bg, level, true);
                    out.push_str(&fg);
                    out.push_str(&bg);
                    out.push_str(&clean);
                    if !fg.is_empty() {
                        out.push_str("\x1b[39m");
                    }
                    if !bg.is_empty() {
                        out.push_str("\x1b[49m");
                    }
                }
            };
            if let Some(prev) = i
                .checked_sub(1)
                .map(|j| &row[j])
                .filter(|prev| prev.flex == 0)
            {
                if !prev.merge {
                    let index = position.separator
                        % config["separators"]
                            .as_array()
                            .map_or(1, |s| s.len().max(1));
                    let sep = config["separators"][index].as_str().unwrap_or("\u{e0b0}");
                    let (left, right) = if config["separatorInvertBackground"][index] == true {
                        (b, prev)
                    } else {
                        (prev, b)
                    };
                    let (fg, bg) = match (left.bg, right.bg) {
                        ("", other) | (other, "") => (other, ""),
                        (a, c) if a == c => (left.fg, c),
                        pair => pair,
                    };
                    edge(sep, fg, bg);
                    if level > 0 && (prev.item["bold"] == true || settings["globalBold"] == true) {
                        out.push_str("\x1b[22m");
                    }
                    position.separator += 1;
                }
            } else {
                edge(
                    cycle(&config["startCaps"], position.cap)
                        .as_str()
                        .unwrap_or(""),
                    b.bg,
                    "",
                );
            }
            let gradient = gradient.as_ref().filter(|_| width > 1);
            let bold = b.item["bold"] == true || settings["globalBold"] == true;
            let dim = b.item["dim"] == true;
            if level > 0 {
                if bold {
                    out.push_str("\x1b[1m");
                }
                if dim {
                    out.push_str("\x1b[2m");
                }
                if gradient.is_none() {
                    out.push_str(&colors::code(b.fg, level, false));
                }
                out.push_str(&colors::code(b.bg, level, true));
            }
            if let Some(gradient) = gradient {
                out.push_str(&gradient.line(&b.text, &mut column, width));
            } else {
                out.push_str(&b.text);
            }
            if level > 0 {
                out.push_str("\x1b[49m\x1b[39m");
                let boundary = if b.flex > 0 || i + 1 == row.len() {
                    cycle(&config["endCaps"], position.cap).as_str().is_some()
                } else {
                    !b.merge
                };
                if bold && dim && boundary {
                    out.push_str("\x1b[22;1m");
                } else if dim || (bold && !boundary) {
                    out.push_str("\x1b[22m");
                }
            }
            if b.flex > 0 || i + 1 == row.len() {
                if let Some(cap) = cycle(&config["endCaps"], position.cap).as_str() {
                    let cap: String = cap.chars().filter(|c| !c.is_control()).collect();
                    out.push_str(&colors::code(b.bg, level, false));
                    out.push_str(&cap);
                    if level > 0 {
                        out.push_str("\x1b[39m");
                    }
                }
                if level > 0 && bold && cycle(&config["endCaps"], position.cap).as_str().is_some() {
                    out.push_str("\x1b[22m");
                }
                position.cap += 1;
                out.extend(std::iter::repeat_n(FLEX, b.flex));
            }
        }
        if level > 0 {
            out.push_str("\x1b[0m");
        }
        result.push(out);
    }
    result
}
