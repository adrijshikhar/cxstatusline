// A spacer can only originate in layout, never in a widget.
pub fn sanitize(out: &mut String, text: &str, keep_sgr: bool, keep_flex: bool) {
    let mut chars = text.char_indices().peekable();
    while let Some((_, ch)) = chars.next() {
        let intro = match ch {
            '\x1b' => match chars.next() {
                Some((_, next)) => next,
                None => break,
            },
            '\u{9b}' => '[',
            '\u{90}' | '\u{98}' | '\u{9d}'..='\u{9f}' => ']',
            '\x01' if keep_flex => {
                out.push(ch);
                continue;
            }
            '\t' => {
                out.push(' ');
                continue;
            }
            _ if ch.is_control() => continue,
            _ => {
                out.push(ch);
                continue;
            }
        };
        match intro {
            '[' => {
                let start = chars.peek().map_or(text.len(), |&(i, _)| i);
                while chars.next_if(|&(_, c)| (' '..='?').contains(&c)).is_some() {}
                if let Some((end, 'm')) = chars.next_if(|&(_, c)| ('@'..='~').contains(&c)) {
                    let codes = &text[start..end];
                    if codes
                        .bytes()
                        .all(|b| matches!(b, b'0'..=b'9' | b';' | b':'))
                    {
                        if keep_sgr {
                            out.push('\x1b');
                        }
                        out.push('[');
                        out.push_str(codes);
                        out.push('m');
                    }
                }
            }
            ']' | 'P' | 'X' | '^' | '_' => {
                // OSC, DCS, SOS, PM and APC. A fresh escape starts a new sequence.
                while let Some((_, c)) = chars.next_if(|&(_, c)| c != '\x1b') {
                    if matches!(c, '\x07' | '\u{9c}') {
                        break;
                    }
                }
            }
            ' '..='/' => {
                while chars.next_if(|&(_, c)| (' '..='/').contains(&c)).is_some() {}
                chars.next_if(|&(_, c)| ('0'..='~').contains(&c));
            }
            _ => {}
        }
    }
}
