//! Payload v1. Keep the allowlist and output order in sync with src/payload.ts.
#![forbid(unsafe_code)]

use serde_json::{Map, Value, value::RawValue};
use std::collections::HashMap;

// Validate JSON before decoding individual fields. An out-of-range number such
// as 1e400 should drop one field, not invalidate the entire payload.
type Fields<'a> = HashMap<String, &'a RawValue>;

fn section<'a>(source: &Fields<'a>, key: &str) -> Option<Fields<'a>> {
    serde_json::from_str(source.get(key)?.get()).ok()
}

fn number(value: &RawValue) -> Option<Value> {
    let n = value.get().parse::<f64>().ok()?;
    if n.fract() == 0. && n.abs() < (1u64 << 53) as f64 {
        return Some(Value::from(n as i64));
    }
    n.is_finite().then(|| Value::from(n))
}

fn string(value: &RawValue) -> Option<Value> {
    serde_json::from_str::<String>(value.get())
        .ok()
        .map(Value::from)
}

fn fields(
    source: &Fields,
    keys: &[&str],
    read: fn(&RawValue) -> Option<Value>,
) -> Map<String, Value> {
    keys.iter()
        .filter_map(|&key| Some((key.to_owned(), read(source.get(key)?)?)))
        .collect()
}

// JavaScript String(version) is part of the error message.
fn number_label(n: f64) -> String {
    if n == 0. {
        return "0".into();
    }
    if n.is_infinite() {
        return if n > 0. { "Infinity" } else { "-Infinity" }.into();
    }
    if !(1e-6..1e21).contains(&n.abs()) {
        let text = format!("{n:e}");
        if n.abs() >= 1e21 {
            return text.replace('e', "e+");
        }
        return text;
    }
    n.to_string()
}

// Array-to-string joins nested elements, with null represented by an empty slot.
// Work iteratively so that an unusual version cannot exhaust the process stack.
fn version_label(version: &str) -> Result<String, String> {
    let mut label = String::new();
    let mut next = vec![(version, false)];
    while let Some((val, inner)) = next.pop() {
        match val.as_bytes()[0] {
            b'[' => {
                let values: Vec<&RawValue> =
                    serde_json::from_str(val).map_err(|_| "payload is not valid JSON")?;
                for (index, item) in values.into_iter().enumerate().rev() {
                    next.push((item.get(), true));
                    if index > 0 {
                        next.push((",", true));
                    }
                }
            }
            b'{' => label.push_str("[object Object]"),
            b'"' => label.push_str(
                &serde_json::from_str::<String>(val).map_err(|_| "payload is not valid JSON")?,
            ),
            b'n' if inner => {}
            _ => {
                if let Ok(n) = val.parse::<f64>() {
                    label.push_str(&number_label(n));
                } else {
                    label.push_str(val);
                }
            }
        }
    }
    Ok(label)
}

// Node writes unpaired UTF-16 code units as replacement characters on UTF-8 stdout.
fn repair_surrogates(text: &str) -> String {
    let mut bytes = text.as_bytes().to_vec();
    let code = |b: &[u8]| -> Option<u16> {
        u16::from_str_radix(
            std::str::from_utf8(b.strip_prefix(b"\\u")?.get(..4)?).ok()?,
            16,
        )
        .ok()
    };
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != b'\\' {
            i += 1;
            continue;
        }
        if let Some(n @ 0xd800..=0xdfff) = code(&bytes[i..]) {
            if n <= 0xdbff && matches!(code(&bytes[i + 6..]), Some(0xdc00..=0xdfff)) {
                i += 12;
            } else {
                bytes[i + 2..i + 6].copy_from_slice(b"fffd");
                i += 6;
            }
        } else {
            i += 2;
        }
    }
    String::from_utf8(bytes).unwrap()
}

pub fn parse_payload(text: &str) -> Result<Value, String> {
    let fixed;
    let text = if text.contains("\\u") {
        fixed = repair_surrogates(text);
        &fixed
    } else {
        text
    };
    let raw: &RawValue = serde_json::from_str(text).map_err(|_| "payload is not valid JSON")?;
    if !raw.get().starts_with('{') {
        return Err("payload must be a JSON object".into());
    }
    let input: Fields = serde_json::from_str(raw.get()).map_err(|_| "payload is not valid JSON")?;
    let version = input
        .get("payload_version")
        .ok_or("payload_version is required")?
        .get();
    if version.parse::<f64>() != Ok(1.0) {
        let label = version_label(version)?;
        return Err(format!(
            "payload_version {label} is not supported; only 1 is"
        ));
    }
    let mut out = Map::new();
    out.insert("payload_version".into(), 1.into());
    if let Some(model) = section(&input, "model") {
        out.insert(
            "model".into(),
            fields(&model, &["name", "reasoning"], string).into(),
        );
    }
    if let Some(git) = section(&input, "git") {
        let mut clean = fields(&git, &["branch"], string);
        if let Some(changes) = section(&git, "changes") {
            let counts = fields(&changes, &["additions", "deletions"], number);
            if counts.len() == 2 {
                clean.insert("changes".into(), counts.into());
            }
        }
        clean.extend(fields(&git, &["pr"], number));
        out.insert("git".into(), clean.into());
    }
    if let Some(usage) = section(&input, "usage") {
        let mut clean = fields(
            &usage,
            &[
                "context_used",
                "context_remaining",
                "context_tokens",
                "context_window",
                "used_tokens",
                "input_tokens",
                "output_tokens",
                "cached_input_tokens",
            ],
            number,
        );
        for key in ["five_hour", "weekly"] {
            if let Some(window) = section(&usage, key) {
                let mut rate = fields(&window, &["used"], number);
                rate.extend(fields(&window, &["resets_at"], string));
                clean.insert(key.into(), rate.into());
            }
        }
        out.insert("usage".into(), clean.into());
    }
    if let Some(session) = section(&input, "session") {
        let clean = fields(
            &session,
            &[
                "id",
                "cwd",
                "project_root",
                "hostname",
                "approval_mode",
                "permissions",
                "run_state",
                "codex_version",
                "started_at",
                "thread_title",
            ],
            string,
        );
        out.insert("session".into(), clean.into());
    }
    Ok(out.into())
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn preserves_empty_sections_and_omits_incomplete_counts() {
        let parsed = parse_payload(
            r#"{"payload_version":1,"git":{"changes":{"additions":0}},"model":[],"usage":{"weekly":{"used":1e400},"input_tokens":0}}"#,
        );
        assert_eq!(
            parsed,
            Ok(json!({"payload_version":1,"git":{},"usage":{"input_tokens":0,"weekly":{}}}))
        );
    }

    #[test]
    fn rejects_string_version_even_when_it_looks_numeric() {
        let parsed = parse_payload(r#"{"payload_version":"1"}"#);
        assert_eq!(
            parsed,
            Err("payload_version 1 is not supported; only 1 is".into())
        );
    }
}
