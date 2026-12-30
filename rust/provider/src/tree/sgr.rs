use crate::text::sanitize;

pub const NAMES: [&str; 8] = [
    "black", "red", "green", "yellow", "blue", "magenta", "cyan", "white",
];
pub const RGB: [u32; 16] = [
    0, 0xcc0000, 0x4e9a06, 0xc4a000, 0x3465a4, 0x75507b, 0x06989a, 0xd3d7cf, 0x555753, 0xef2929,
    0x8ae234, 0xfce94f, 0x729fcf, 0xad7fa8, 0x34e2e2, 0xeeeeec,
];

#[derive(Clone, Copy, Default, PartialEq, Eq, Debug)]
pub struct Style {
    pub fg: Option<Color>,
    pub bg: Option<Color>,
    pub bold: bool,
    pub dim: bool,
    pub italic: bool,
    pub underline: bool,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Color {
    Named(usize),
    Rgb(u32),
}

impl Color {
    pub fn label(self) -> String {
        match self {
            Self::Named(n) => NAMES[n].to_owned(),
            Self::Rgb(n) => format!("#{n:06x}"),
        }
    }
    pub fn dimmed(self) -> Self {
        let value = match self {
            Self::Named(n) => RGB[n],
            Self::Rgb(rgb) => rgb,
        };
        Self::Rgb(
            [0, 8, 16]
                .iter()
                .map(|s| ((((value >> s) & 255u32) + 129) / 2) << s)
                .sum(),
        )
    }
}

fn palette(n: u8) -> Color {
    match n {
        0..=7 => Color::Named(n as usize),
        8..=15 => Color::Rgb(RGB[n as usize]),
        16..=231 => {
            let c = |i: u8| [0, 95, 135, 175, 215, 255][(i % 6) as usize];
            let v = n - 16;
            Color::Rgb(u32::from_be_bytes([0, c(v / 36), c(v / 6), c(v)]))
        }
        _ => Color::Rgb(u32::from(8 + 10 * (n - 232)) * 0x010101),
    }
}

fn apply(style: &mut Style, parameters: &str) {
    let mut codes = parameters.split(';').map(|p| {
        if p.is_empty() {
            Some(0)
        } else {
            p.parse::<u8>().ok()
        }
    });
    while let Some(code) = codes.next() {
        let Some(code) = code else { continue };
        match code {
            0 => *style = Style::default(),
            1 => style.bold = true,
            2 => style.dim = true,
            3 => style.italic = true,
            4 => style.underline = true,
            22 => {
                style.dim = false;
                style.bold = false;
            }
            23 => style.italic = false,
            24 => style.underline = false,
            39 => style.fg = None,
            49 => style.bg = None,
            30..=37 => style.fg = Some(palette(code - 30)),
            40..=47 => style.bg = Some(palette(code - 40)),
            90..=97 => style.fg = Some(palette(code - 90 + 8)),
            100..=107 => style.bg = Some(palette(code - 100 + 8)),
            38 | 48 | 58 => {
                let mode = codes.next().flatten();
                let color = if mode == Some(5) {
                    codes.next().flatten().map(palette)
                } else {
                    match (
                        mode,
                        codes.next().flatten(),
                        codes.next().flatten(),
                        codes.next().flatten(),
                    ) {
                        (Some(2), Some(r), Some(g), Some(b)) => {
                            Some(Color::Rgb(u32::from_be_bytes([0, r, g, b])))
                        }
                        _ => None,
                    }
                };
                if let Some(color) = color {
                    if code == 38 {
                        style.fg = Some(color);
                    }
                    if code == 48 {
                        style.bg = Some(color);
                    }
                }
            }
            _ => (),
        }
    }
}

#[derive(Clone, Debug)]
pub struct Run {
    pub text: String,
    pub style: Style,
}

pub fn parse_sgr(input: &str) -> Vec<Run> {
    let mut clean = String::new();
    sanitize(&mut clean, input, true, true);
    let mut runs: Vec<Run> = Vec::new();
    let mut style = Style::default();
    for (i, part) in clean.split("\x1b[").enumerate() {
        let text = if i == 0 {
            part
        } else {
            let Some((params, text)) = part.split_once('m') else {
                continue;
            };
            apply(&mut style, params);
            text
        };
        if text.is_empty() {
            continue;
        }
        if let Some(last) = runs.last_mut().filter(|last| last.style == style) {
            last.text.push_str(text);
        } else {
            runs.push(Run {
                text: text.into(),
                style,
            });
        }
    }
    runs
}
