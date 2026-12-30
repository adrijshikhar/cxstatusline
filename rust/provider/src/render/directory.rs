use serde_json::Value;
use std::fmt::Write;
use unicode_segmentation::UnicodeSegmentation;

pub(super) fn display(path: &str, home: Option<&str>, meta: &Value) -> String {
    let fish = meta["fishStyle"] == "true";
    let sep = if path.contains('\\') && !path.contains('/') {
        "\\"
    } else {
        "/"
    };
    let mut path = path.to_owned();
    if (fish || meta["abbreviateHome"] == "true")
        && let Some(home) = home.filter(|s| !s.is_empty())
        && let Some(rest) = path.strip_prefix(home)
        && (rest.is_empty() || rest.starts_with(['/', '\\']))
    {
        path = format!("~{rest}");
    }
    let mut parts: Vec<_> = path.split(['/', '\\']).filter(|s| !s.is_empty()).collect();
    if fish {
        let root = &path[..path.len() - path.trim_start_matches(['/', '\\']).len()];
        let n = parts.len().saturating_sub(2);
        for part in parts.iter_mut().skip(1).take(n) {
            let keep = if part.starts_with('.') { 2 } else { 1 };
            if let Some((end, _)) = part.grapheme_indices(true).nth(keep) {
                *part = &part[..end];
            }
        }
        return format!("{root}{}", parts.join(sep));
    }
    let tilde = parts.first() == Some(&"~");
    if let Some(n) = meta["segments"]
        .as_str()
        .and_then(|s| s.parse::<usize>().ok())
        && n > 0
        && n < parts.len() - usize::from(tilde)
    {
        let prefix = if tilde {
            format!("~{sep}")
        } else {
            String::new()
        };
        return format!("{prefix}...{sep}{}", parts[parts.len() - n..].join(sep));
    }
    path
}

// Only the terminal receives these URLs. Keep the path absolute, never interpolate
// settings as a scheme, and escape bytes that could change URI or OSC syntax.
pub(super) fn link(path: &str, mode: &str) -> Option<String> {
    let mut url = match mode {
        "file" => "file://".to_owned(),
        "cursor" | "vscode" | "zed" => format!("{mode}://file"),
        _ => return None,
    };
    let normalized = path.replace('\\', "/");
    let mut path = path;
    if path.starts_with(r"\\") || path.starts_with("//") {
        let (host, rest) = normalized[2..]
            .split_once('/')
            .unwrap_or((&normalized[2..], ""));
        if host.is_empty()
            || !host
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
        {
            return None;
        }
        if mode != "file" {
            url.push_str("//");
        }
        url.push_str(&host.to_ascii_lowercase());
        url.push('/');
        path = rest;
    } else if matches!(
        normalized.as_bytes(),
        [b'a'..=b'z' | b'A'..=b'Z', b':', b'/', ..]
    ) {
        url.push('/');
        url.push_str(&normalized[..2]);
        path = &normalized[2..];
    } else if !path.starts_with('/') {
        return None;
    }
    for b in path.bytes() {
        if b.is_ascii_alphanumeric() || b"/-_.!~*'()".contains(&b) {
            url.push(b as char)
        } else {
            let _ = write!(url, "%{b:02X}");
        }
    }
    Some(url)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn home_boundaries_and_segments() {
        let meta = json!({"segments":"1","abbreviateHome":"true"});
        assert_eq!(display("/house/a/b", Some("/house"), &meta), "~/.../b");
        assert_eq!(display("/household/a/b", Some("/house"), &meta), ".../b");
        assert_eq!(
            display(r"C:\foo\bar\baz", Some(r"C:\foo"), &meta),
            r"~\...\baz"
        );
        let fish = json!({"fishStyle":"true","segments":"1"});
        assert_eq!(
            display("/house/.local/👩‍💻tools/src", Some("/house"), &fish),
            "~/.l/👩‍💻/src"
        );
    }
    #[test]
    fn link_encodes_url_and_terminal_controls() {
        assert_eq!(
            link("/a?# \x1b\\", "file").unwrap(),
            "file:///a%3F%23%20%1B%5C"
        );
        assert_eq!(
            link(r"C:\foo\a b", "vscode").unwrap(),
            "vscode://file/C:/foo/a%20b"
        );
        assert!(link("/a", "javascript").is_none());
        assert!(link(r"\\u@host\folder", "file").is_none());
    }
}
