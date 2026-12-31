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
fn version_label(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Number(n) => n
            .as_f64()
            .map(crate::js::number_to_string)
            .unwrap_or_else(|| n.to_string()),
        Value::Object(_) => "[object Object]".into(),
        Value::Array(items) => items
            .iter()
            .map(|v| {
                if v.is_null() {
                    String::new()
                } else {
                    version_label(v)
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        _ => value.to_string(),
    }
}

pub fn parse_payload(text: String) -> Result<Value, String> {
    let raw: &RawValue = serde_json::from_str(&text).map_err(|_| "payload is not valid JSON")?;
    if !raw.get().starts_with('{') {
        return Err("payload must be a JSON object".into());
    }
    let input: Fields = serde_json::from_str(raw.get()).map_err(|_| "payload is not valid JSON")?;
    let version = input
        .get("payload_version")
        .ok_or("payload_version is required")?
        .get();
    if version.parse::<f64>() != Ok(1.0) {
        let label = match version.parse::<f64>() {
            Ok(n) => crate::js::number_to_string(n),
            Err(_) => version_label(
                &serde_json::from_str(version).map_err(|_| "payload is not valid JSON")?,
            ),
        };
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
        let parsed = parse_payload(r#"{"payload_version":1,"git":{"changes":{"additions":0}},"model":[],"usage":{"weekly":{"used":1e400},"input_tokens":0}}"#.into());
        assert_eq!(
            parsed,
            Ok(json!({"payload_version":1,"git":{},"usage":{"input_tokens":0.0,"weekly":{}}}))
        );
    }

    #[test]
    fn rejects_string_version_even_when_it_looks_numeric() {
        let parsed = parse_payload(r#"{"payload_version":"1"}"#.into());
        assert_eq!(
            parsed,
            Err("payload_version 1 is not supported; only 1 is".into())
        );
    }
}
