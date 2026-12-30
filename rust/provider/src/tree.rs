//! Codex footer trees. Segments within a row are separated by flexible spacers.
pub(crate) mod sgr;
use serde_json::{Value, json};
use sgr::{Color, Run, Style, parse_sgr};
use unicode_segmentation::UnicodeSegmentation;
use unicode_width::UnicodeWidthStr;

pub const FLEX: char = '\x01';
const MAX_TEXT: usize = 16384;
type Row = Vec<Vec<Run>>;

pub fn within_limits(tree: &Value) -> bool {
    let mut stack = vec![(tree, 0)];
    let (mut count, mut text) = (0, 0);
    while let Some((node, depth)) = stack.pop() {
        count += 1;
        if count > 256 || depth > 16 {
            return false;
        }
        if let Some(s) = node.as_str() {
            text += s.len();
        }
        if let Some(children) = node["children"].as_array() {
            stack.extend(children.iter().map(|child| (child, depth + 1)))
        }
    }
    text <= MAX_TEXT && serde_json::to_vec(tree).is_ok_and(|bytes| bytes.len() <= 65536)
}

fn segments(line: &str) -> Row {
    let mut row = vec![vec![]];
    for run in parse_sgr(line) {
        for (i, text) in run.text.split(FLEX).enumerate() {
            if i > 0 {
                row.push(vec![])
            }
            if !text.is_empty() {
                row.last_mut().unwrap().push(Run {
                    text: text.into(),
                    style: run.style,
                })
            }
        }
    }
    row
}

fn text_node(run: &Run) -> Value {
    let s = run.style;
    let mut props = json!({"preserveWhitespace":true});
    let fg = if s.dim {
        Some(s.fg.map_or(Color::Rgb(0x808080), Color::dimmed))
    } else {
        s.fg
    };
    if let Some(color) = fg {
        props["color"] = json!(color.label())
    }
    if s.bold {
        props["weight"] = json!("bold")
    }
    if s.italic {
        props["italic"] = json!(true)
    }
    if s.underline {
        props["underline"] = json!(true)
    }
    json!({"type":"text","props":props,"children":[run.text]})
}

fn column(rows: &[Row]) -> Value {
    let mut children = vec![];
    for row in rows {
        let mut blocks = vec![];
        for (i, runs) in row.iter().enumerate() {
            if i > 0 {
                blocks.push(json!({"type":"spacer"}))
            }
            for group in runs.chunk_by(|a, b| a.style.bg == b.style.bg) {
                let nodes: Vec<_> = group.iter().map(text_node).collect();
                let block = json!({"type":"text","props":{"maxLines":1},"children":nodes});
                blocks.push(match group[0].style.bg {
                    Some(bg)=>json!({"type":"row","props":{"gap":0,"background":bg.label()},"children":[block]}),
                    None=>block
                });
            }
        }
        children.push(json!({"type":"row","props":{"gap":0},"children":blocks}));
    }
    json!({"type":"col","props":{"gap":0},"children":children})
}

// Join before segmenting: a single grapheme can span several foreground colors.
fn reduce(stretch: &[Run], limit: usize) -> Vec<Run> {
    if stretch.len() <= limit {
        return stretch.to_vec();
    }
    let text: String = stretch.iter().map(|r| r.text.as_str()).collect();
    let mut pieces = vec![String::new(); limit];
    let (mut end, mut index, mut start) = (stretch[0].text.len(), 0, 0);
    let width = text.width().max(1);
    let mut styles = vec![];
    for (byte, glyph) in text.grapheme_indices(true) {
        while byte >= end {
            index += 1;
            end += stretch[index].text.len();
        }
        styles.push(stretch[index].style);
        let next = start + glyph.width();
        let piece = ((start + next) * limit / (2 * width)).min(limit - 1);
        pieces[piece].push_str(glyph);
        start = next;
    }
    pieces.retain(|s| !s.is_empty());
    let n = pieces.len();
    pieces
        .into_iter()
        .enumerate()
        .map(|(i, text)| {
            let at = if n == 1 {
                (styles.len() - 1) / 2
            } else {
                (i * (styles.len() - 1) + (n - 1) / 2) / (n - 1)
            };
            Run {
                text,
                style: styles[at],
            }
        })
        .collect()
}

fn plain(mut parts: Vec<String>, budget: Option<usize>) -> Row {
    if let Some(bytes) = budget {
        if parts.len() > 9 {
            let tail = parts.split_off(8);
            parts.push(tail.join(" "))
        }
        if parts.iter().map(String::len).sum::<usize>() > bytes {
            let mut room = bytes - '…'.len_utf8();
            for (i, part) in parts.iter_mut().enumerate() {
                if part.len() > room {
                    let end = part
                        .grapheme_indices(true)
                        .take_while(|(at, _)| *at <= room)
                        .last()
                        .map_or(0, |(at, _)| at);
                    part.truncate(end);
                    part.push('…');
                    parts.truncate(i + 1);
                    break;
                }
                room -= part.len();
            }
        }
    }
    parts
        .into_iter()
        .map(|text| {
            if text.is_empty() {
                vec![]
            } else {
                vec![Run {
                    text,
                    style: Style::default(),
                }]
            }
        })
        .collect()
}

pub fn to_tree(lines: &[String]) -> Value {
    let rows: Vec<_> = lines.iter().map(|line| segments(line)).collect();
    let initial = column(&rows);
    if within_limits(&initial) {
        return initial;
    }
    for limit in [12, 6, 3, 1] {
        let reduced: Vec<_> = rows
            .iter()
            .map(|row| {
                row.iter()
                    .map(|runs| {
                        runs.chunk_by(|a, b| {
                            Style {
                                fg: None,
                                ..a.style
                            } == Style {
                                fg: None,
                                ..b.style
                            }
                        })
                        .flat_map(|s| reduce(s, limit))
                        .collect()
                    })
                    .collect()
            })
            .collect();
        let tree = column(&reduced);
        if within_limits(&tree) {
            return tree;
        }
    }
    let texts: Vec<Vec<String>> = rows
        .iter()
        .map(|row| {
            row.iter()
                .map(|runs| runs.iter().map(|run| run.text.as_str()).collect())
                .collect()
        })
        .collect();
    let simple = column(
        &texts
            .iter()
            .map(|r| plain(r.clone(), None))
            .collect::<Vec<_>>(),
    );
    if within_limits(&simple) {
        return simple;
    }
    let share = MAX_TEXT / texts.len().clamp(1, 3);
    column(
        &texts
            .into_iter()
            .take(3)
            .map(|r| plain(r, Some(share)))
            .collect::<Vec<_>>(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limits_include_the_boundary() {
        for extra in 0..=1 {
            let expected = extra == 0;
            let nodes = json!({"type":"row","children":vec!["";255+extra]});
            assert_eq!(within_limits(&nodes), expected);
            let mut nested = json!("leaf");
            for _ in 0..16 + extra {
                nested = json!({"type":"row","children":[nested]});
            }
            assert_eq!(within_limits(&nested), expected);
            assert_eq!(
                within_limits(&json!("x".repeat(MAX_TEXT + extra))),
                expected
            );
            let mut large = json!({"type":"text","props":{"color":""},"children":[""]});
            let room = 65536 - serde_json::to_vec(&large).unwrap().len();
            large["props"]["color"] = json!("x".repeat(room + extra));
            assert_eq!(within_limits(&large), expected);
        }
    }

    #[test]
    fn redacts_terminal_commands_and_converts_colors() {
        let input = "\x1b]52;c;ignored\x07\x1b[1;2;3;4;38;5;16;48;2;34;51;68mOK\x1b[0m\x01plain";
        let tree = to_tree(&[input.into()]);
        let blocks = &tree["children"][0]["children"];
        assert_eq!(blocks[0]["props"]["background"], "#223344");
        let run = &blocks[0]["children"][0]["children"][0];
        assert_eq!(run["children"][0], "OK");
        assert_eq!(
            run["props"],
            json!({"color":"#404040","weight":"bold","italic":true,"underline":true,"preserveWhitespace":true})
        );
        assert_eq!(blocks[1]["type"], "spacer");
        assert_eq!(blocks[2]["children"][0]["children"][0], "plain");
    }

    #[test]
    fn oversize_gradient_coalesces_colors_without_splitting_graphemes() {
        let line = "\x1b[31me\x1b[32m\u{301}".repeat(180);
        let tree = to_tree(&[line]);
        assert!(within_limits(&tree));
        let runs = tree["children"][0]["children"][0]["children"]
            .as_array()
            .unwrap();
        assert_eq!(runs.len(), 12);
        for run in runs {
            assert_eq!(run["children"][0], "e\u{301}".repeat(15));
        }
    }

    #[test]
    fn excessive_text_and_spacers_share_the_budget_between_rows() {
        let line = "👩‍🚀".repeat(8000) + "\x01".repeat(300).as_str();
        let tree = to_tree(&vec![line; 3]);
        assert!(within_limits(&tree));
        for row in tree["children"].as_array().unwrap() {
            let text = row["children"][0]["children"][0]["children"][0]
                .as_str()
                .unwrap();
            assert!(text.ends_with("👩‍🚀…"));
        }
    }
}
