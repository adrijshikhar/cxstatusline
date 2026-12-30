use crate::tree::sgr::{NAMES, RGB};

const INDEX: [u8; 16] = [
    16, 160, 70, 178, 26, 96, 30, 188, 59, 203, 155, 227, 111, 140, 80, 231,
];

pub fn code(name: &str, level: u64, bg: bool) -> String {
    if level == 0 || name.is_empty() || name == "none" {
        return String::new();
    }
    let code = if bg { 48 } else { 38 };
    if let Some(hex) = name.strip_prefix("hex:") {
        if level >= 2
            && hex.len() == 6
            && let Ok(rgb) = u32::from_str_radix(hex, 16)
        {
            return truecolor(code, rgb);
        }
        return String::new();
    }
    if let Some(value) = name.strip_prefix("ansi256:") {
        if level >= 2
            && let Ok(index) = value.parse::<u8>()
        {
            return format!("\x1b[{code};5;{index}m");
        }
        return String::new();
    }
    let base = name.strip_prefix("bg").unwrap_or(name);
    let bright = base
        .strip_prefix("bright")
        .or_else(|| base.strip_prefix("Bright"));
    let Some(mut i) = NAMES
        .iter()
        .position(|s| s.eq_ignore_ascii_case(bright.unwrap_or(base)))
    else {
        return String::new();
    };
    if bright.is_some() {
        i += 8;
    }
    match level {
        1 => format!(
            "\x1b[{}m",
            i % 8 + if i >= 8 { 90 } else { 30 } + if bg { 10 } else { 0 }
        ),
        2 => format!("\x1b[{code};5;{}m", INDEX[i]),
        _ => truecolor(code, RGB[i]),
    }
}

fn truecolor(code: u8, rgb: u32) -> String {
    let [_, r, g, b] = rgb.to_be_bytes();
    format!("\x1b[{code};2;{r};{g};{b}m")
}
