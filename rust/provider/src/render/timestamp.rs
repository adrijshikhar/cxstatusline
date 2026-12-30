//! Reset timestamps use local IANA data, so no process or network access is needed.
use chrono::{DateTime, Datelike, Local, Timelike, Utc};
use chrono_tz::Tz;
use serde_json::Value;
use std::sync::LazyLock;

// Intl.DateTimeFormat parts from the reference editor's locale catalog.
// Weekdays begin on Sunday. Local numeric glyphs apply to dates and clocks.
static CALENDAR: LazyLock<Value> =
    LazyLock::new(|| serde_json::from_str(include_str!("calendar.json")).unwrap());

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
    let locale = CALENDAR.get(lang).unwrap_or(&CALENDAR["en-US"]);
    let compact = meta["compact"] == "true";
    let mut result = if meta["weekday"] == "true" {
        locale["weekdays"][dt.weekday().num_days_from_sunday() as usize]
            .as_str()?
            .to_owned()
    } else if compact {
        dt.format("%m-%d").to_string()
    } else {
        dt.format("%Y-%m-%d").to_string()
    };
    let twelve = meta["hour12"] == "true";
    let hour = if twelve { dt.hour12().1 } else { dt.hour() };
    // The reference strips a leading ASCII zero before assembling the time.
    // A localized zero (e.g. Arabic) is retained.
    let digits = locale["digits"].as_str()?;
    let hour_text = format!("{hour:02}");
    let hour_text = if digits.starts_with('0') {
        hour_text.strip_prefix('0').unwrap_or(&hour_text)
    } else {
        &hour_text
    };
    result.push_str(&format!(" {hour_text}:{:02}", dt.minute()));
    if twelve {
        let suffix = locale["period"][usize::from(dt.hour() >= 12)].as_str()?;
        if !suffix.is_empty() {
            result.push(' ');
            result.push_str(suffix);
        }
    }

    if digits != "0123456789" {
        result = result
            .chars()
            .map(|c| {
                c.to_digit(10)
                    .and_then(|d| digits.chars().nth(d as usize))
                    .unwrap_or(c)
            })
            .collect();
    }
    if !compact {
        let offset = dt.offset().local_minus_utc() / 60;
        let name = if offset == 0 && abbreviation == "GMT" {
            "GMT".into()
        } else if offset == 0 {
            locale["utc"].as_str()?.to_owned()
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
    assert_eq!(
        format(
            "2031-03-16T08:30:00Z",
            json!({"weekday":"true","locale":"ar-SA","hour12":"true"})
        ),
        "الأحد ٠٨:٣٠ ص UTC"
    );
    assert_eq!(
        format("2031-01-05T14:30:00Z", json!({"timezone":"Europe/London"})),
        "2031-01-05 14:30 GMT"
    );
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
