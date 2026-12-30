//! Convert Codex's external snapshot to the payload contract. Missing fields are
//! deliberately absent, including totals for which only part of the sum is known.
use serde_json::{Value, json};
use time::OffsetDateTime;

fn present(mut value: Value) -> Value {
    if let Some(fields) = value.as_object_mut() {
        fields.retain(|_, v| !v.is_null());
        if fields.is_empty() {
            return Value::Null;
        }
    }
    value
}

fn iso_time(seconds: f64) -> Option<String> {
    let millis = seconds * 1000.0;
    if millis.abs() > 8_640_000_000_000_000.0 {
        return None;
    }
    let time =
        OffsetDateTime::from_unix_timestamp_nanos(millis.trunc() as i128 * 1_000_000).ok()?;
    let (year, month, day) = time.to_calendar_date();
    let year = if (0..=9999).contains(&year) {
        format!("{year:04}")
    } else {
        format!("{year:+07}")
    };
    let (h, m, s, ms) = time.to_hms_milli();
    Some(format!(
        "{year}-{:02}-{day:02}T{h:02}:{m:02}:{s:02}.{ms:03}Z",
        month as u8
    ))
}

fn window(value: &Value) -> Value {
    present(json!({
        "used": value["used_percent"].as_f64().map(|p|p/100.0),
        "resets_at": value["resets_at"].as_f64().and_then(iso_time),
    }))
}

fn limits(entries: &Value) -> (Value, Value) {
    let Some(codex) = entries
        .as_array()
        .and_then(|a| a.iter().find(|v| v["limit_id"] == "codex"))
    else {
        return (Value::Null, Value::Null);
    };
    let primary = &codex["primary_limit"];
    let secondary = &codex["secondary_limit"];
    let weekly = |v: &Value| {
        v["window_minutes"]
            .as_f64()
            .is_some_and(|m| (9576.0..=10584.0).contains(&m))
    };
    // A primary that isn't weekly wins even when the secondary is five hours.
    // When the primary is weekly only a non-weekly secondary can be five hours.
    let five = if primary.is_object() && !weekly(primary) {
        window(primary)
    } else if weekly(primary) && !weekly(secondary) {
        window(secondary)
    } else {
        Value::Null
    };
    let week = window(if weekly(primary) { primary } else { secondary });
    (five, week)
}

fn used(total: &Value) -> Option<f64> {
    Some(
        total["other_input_tokens"].as_f64()?
            + total["cache_write_input_tokens"].as_f64()?
            + total["output_tokens"].as_f64()?,
    )
}

fn permissions(profile: &Value) -> Option<&'static str> {
    match profile["type"].as_str()? {
        "disabled" => Some("danger-full-access"),
        "external" => Some("external-sandbox"),
        "managed" => match profile["file_system"]["type"].as_str()? {
            "unrestricted" if profile["network"] == "enabled" => Some("danger-full-access"),
            "unrestricted" => Some("external-sandbox"),
            "restricted" if profile["profile_id"] == ":read-only" => Some("read-only"),
            "restricted" if profile["profile_id"] == ":workspace" => Some("workspace-write"),
            _ => None,
        },
        _ => None,
    }
}

pub fn payload(snapshot: &Value, local: &Value) -> Value {
    let thread = &snapshot["thread"];
    let model = &thread["model"];
    let context = &thread["usage"]["context"];
    let total = &thread["usage"]["total"];
    let percent = context["used_percentage"].as_f64();
    let (five, week) = limits(&snapshot["account"]["rate_limits"]);
    present(json!({
        "payload_version":1,
        "model":present(json!({
            "name":model["display_name"].as_str().or_else(||model["id"].as_str()),
            "reasoning":model["reasoning_level"].as_str(),
        })),
        "git":present(json!({
            "branch":local["branch"],"changes":local["changes"],"pr":local["pr"],
        })),
        "usage":present(json!({
            "context_used":percent.map(|n|n / 100.0),
            "context_remaining":percent.map(|n|(100.0-n)/100.0),
            "context_tokens":context["used_tokens"].as_number(),
            "context_window":context["context_window_size"].as_number(),
            "used_tokens":used(total),
            "input_tokens":total["total_input_tokens"].as_number(),
            "output_tokens":total["output_tokens"].as_number(),
            "cached_input_tokens":total["cache_read_input_tokens"].as_number(),
            "five_hour":five,"weekly":week,
        })),
        "session":present(json!({
            "id":thread["id"].as_str(),
            "cwd":thread["workspace"]["cwd"].as_str(),
            "project_root":local["projectRoot"],
            "hostname":local["hostname"],
            "approval_mode":thread["approval"]["policy"].as_str(),
            "permissions":permissions(&thread["permissions"]),
            "run_state":thread["agent"]["state"].as_str(),
            "codex_version":snapshot["app"]["cli_version"].as_str(),
            "thread_title":thread["name"].as_str(),
            "started_at":local["startedAt"],
        })),
    }))
}
