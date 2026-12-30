//! Reset timestamps use local IANA data, so no process or network access is needed.
use chrono::{DateTime, Local, Locale, Timelike, Utc};
use chrono_tz::Tz;
use serde_json::Value;

pub(super) fn absolute(ms: i64, meta: &Value) -> Option<String> {
    let utc = DateTime::<Utc>::from_timestamp_millis(ms)?;
    let zone = meta["timezone"].as_str().unwrap_or("UTC");
    let (dt, abbreviation) = if zone.eq_ignore_ascii_case("local") {
        let local = utc.with_timezone(&Local);
        (local.fixed_offset(), local.format("%Z").to_string())
    } else if let Ok(tz) = zone.parse::<Tz>() {
        let date = utc.with_timezone(&tz);
        (date.fixed_offset(), date.format("%Z").to_string())
    } else {
        return Some(
            utc.format(if meta["compact"] == "true" {
                "%m-%d %H:%MZ"
            } else {
                "%Y-%m-%d %H:%M UTC"
            })
            .to_string(),
        );
    };
    let lang = meta["locale"].as_str().unwrap_or("en-US");
    let locale = lang
        .replace('-', "_")
        .parse::<Locale>()
        .unwrap_or(Locale::en_US);
    let compact = meta["compact"] == "true";
    let mut result = if meta["weekday"] == "true" {
        dt.format_localized("%a", locale).to_string()
    } else if compact {
        dt.format("%m-%d").to_string()
    } else {
        dt.format("%Y-%m-%d").to_string()
    };
    let twelve = meta["hour12"] == "true";
    let hour = if twelve { dt.hour12().1 } else { dt.hour() };
    result.push_str(&format!(" {hour}:{:02}", dt.minute()));
    if twelve {
        let period = dt.format_localized("%p", locale).to_string();
        let suffix = if period.is_empty() {
            if dt.hour() < 12 {
                "AM".into()
            } else {
                "PM".into()
            }
        } else {
            period.replace([' ', '.'], "").to_uppercase()
        };
        result.push_str(&format!(" {suffix}"));
    }
    if !compact {
        let offset = dt.offset().local_minus_utc() / 60;
        let name = if offset == 0 {
            "UTC".into()
        } else if lang == "en-US"
            && matches!(
                abbreviation.as_str(),
                "EST"
                    | "EDT"
                    | "CST"
                    | "CDT"
                    | "MST"
                    | "MDT"
                    | "PST"
                    | "PDT"
                    | "AKST"
                    | "AKDT"
                    | "HST"
            )
        {
            abbreviation
        } else {
            let sign = if offset < 0 { '-' } else { '+' };
            let mins = offset.abs() % 60;
            let suffix = if mins == 0 {
                String::new()
            } else {
                format!(":{mins:02}")
            };
            format!("GMT{sign}{}{suffix}", offset.abs() / 60)
        };
        result.push(' ');
        result.push_str(&name);
    }
    Some(result)
}
#[test]
fn offline_timezone_and_locale() {
    use serde_json::json;
    let format = |date: &str, meta: Value| {
        absolute(
            DateTime::parse_from_rfc3339(date)
                .unwrap()
                .timestamp_millis(),
            &meta,
        )
        .unwrap()
    };
    let ny = json!({"timezone":"America/New_York"});
    assert_eq!(
        format("2031-01-15T14:30:00Z", ny.clone()),
        "2031-01-15 9:30 EST"
    );
    assert_eq!(format("2031-07-15T14:30:00Z", ny), "2031-07-15 10:30 EDT");
    assert_eq!(
        format("2031-03-16T08:30:00Z", json!({})),
        "2031-03-16 8:30 UTC"
    );
    assert_eq!(
        format(
            "2031-03-16T08:30:00Z",
            json!({"weekday":"true","locale":"ja-JP"})
        ),
        "日 8:30 UTC"
    );
}
