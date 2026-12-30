//! Per-widget gradients count non-space characters; line gradients count terminal cells.
use std::fmt::Write;
use std::{collections::HashMap, sync::LazyLock};
use unicode_segmentation::UnicodeSegmentation;
use unicode_width::UnicodeWidthStr;

static PRESETS: LazyLock<HashMap<String, Vec<String>>> =
    LazyLock::new(|| serde_json::from_str(include_str!("gradients.json")).unwrap());

pub struct Gradient {
    stops: Vec<[f64; 3]>,
    level: u64,
}

fn lab(color: u32) -> [f64; 3] {
    let [_, r, g, b] = color.to_be_bytes().map(|c| {
        let v = c as f64 / 255.0;
        if v <= 0.04045 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    });
    let l = (0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b).cbrt();
    let m = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b).cbrt();
    let s = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b).cbrt();
    [
        0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ]
}

fn rgb([light, a, b]: [f64; 3]) -> [u8; 3] {
    let l = (light + 0.3963377774 * a + 0.2158037573 * b).powi(3);
    let m = (light - 0.1055613458 * a - 0.0638541728 * b).powi(3);
    let s = (light - 0.0894841775 * a - 1.291485548 * b).powi(3);
    [
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ]
    .map(|c| {
        let v = if c <= 0.0031308 {
            12.92 * c
        } else {
            1.055 * c.powf(1.0 / 2.4) - 0.055
        };
        (v * 255.0).round() as u8
    })
}

fn palette([r, g, b]: [u8; 3]) -> u8 {
    if r == g && g == b {
        return match r {
            0..=7 => 16,
            249.. => 231,
            _ => 232 + ((r - 8) as f64 * 24.0 / 247.0).round() as u8,
        };
    }
    let [r, g, b] = [r, g, b].map(|v| (v as f64 / 51.0).round() as u8);
    16 + 36 * r + 6 * g + b
}

impl Gradient {
    pub fn parse(spec: &str, level: u64) -> Option<Self> {
        if level < 2 {
            return None;
        }
        let body = spec.strip_prefix("gradient:")?.trim();
        let names = PRESETS.get(&body.to_ascii_lowercase());
        let tokens: Vec<_> = match names {
            Some(stops) => stops.iter().map(String::as_str).collect(),
            None => body
                .split(if body.contains(',') { ',' } else { '-' })
                .collect(),
        };
        let stops: Vec<_> = tokens
            .into_iter()
            .filter_map(|v| {
                let v = v.trim();
                let hex = v
                    .strip_prefix("hex:")
                    .or_else(|| v.strip_prefix('#'))
                    .unwrap_or(v);
                (hex.len() == 6)
                    .then(|| u32::from_str_radix(hex, 16).ok())
                    .flatten()
                    .map(lab)
            })
            .collect();
        (stops.len() >= 2).then_some(Self { stops, level })
    }
    pub fn code(&self, out: &mut String, column: usize, width: usize, bg: bool) {
        let pos = (column as f64 / width.saturating_sub(1).max(1) as f64).min(1.0)
            * (self.stops.len() - 1) as f64;
        let i = (pos as usize).min(self.stops.len() - 2);
        let from = self.stops[i];
        let to = self.stops[i + 1];
        let color = rgb(std::array::from_fn(|j| {
            from[j] + (to[j] - from[j]) * (pos - i as f64)
        }));
        let code = if bg { 48 } else { 38 };
        if self.level == 2 {
            let _ = write!(out, "\x1b[{code};5;{}m", palette(color));
        } else {
            let [r, g, b] = color;
            let _ = write!(out, "\x1b[{code};2;{r};{g};{b}m");
        }
    }

    pub fn widget(&self, text: &str) -> String {
        let width = text
            .chars()
            .filter(|c| !c.is_whitespace() && !c.is_control())
            .count();
        let mut out = String::new();
        let mut col = 0;
        for ch in text.chars() {
            if !ch.is_whitespace() && !ch.is_control() {
                self.code(&mut out, col, width, false);
                col += 1;
            }
            out.push(ch);
        }
        out
    }

    pub fn line(&self, text: &str, column: &mut usize, width: usize) -> String {
        let mut out = String::new();
        for (i, part) in text.split("\x1b[").enumerate() {
            let visible = if i == 0 {
                part
            } else if let Some((params, visible)) = part.split_once('m') {
                if params != "39"
                    && !params.starts_with("38;")
                    && !matches!(params.parse::<u8>(), Ok(30..=37 | 90..=97))
                {
                    let _ = write!(out, "\x1b[{params}m");
                }
                visible
            } else {
                continue;
            };
            for glyph in visible.graphemes(true) {
                if !matches!(glyph, "\x01" | "\x02" | "\x03") {
                    self.code(&mut out, *column, width, false);
                    *column += glyph.width()
                }
                out.push_str(glyph);
            }
        }
        out
    }
}
