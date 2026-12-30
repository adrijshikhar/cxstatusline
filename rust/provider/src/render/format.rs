use serde_json::Value;
use time::{OffsetDateTime, format_description::well_known::Rfc3339};

pub fn timestamp(text: &Value) -> Option<i64> {
    Some(
        (OffsetDateTime::parse(text.as_str()?, &Rfc3339)
            .ok()?
            .unix_timestamp_nanos()
            / 1_000_000) as i64,
    )
}

pub fn duration(ms: i64, compact: bool, days: bool) -> String {
    let mut mins = ms.max(0) / 60000;
    let mut parts = Vec::new();
    if days && mins >= 1440 {
        parts.push(format!("{}d", mins / 1440));
        mins %= 1440;
    }
    if mins >= 60 {
        parts.push(format!("{}{}", mins / 60, if compact { "h" } else { "hr" }));
    }
    if mins % 60 != 0 || parts.is_empty() {
        parts.push(format!("{}m", mins % 60));
    }
    parts.join(if compact { "" } else { " " })
}

pub struct Format<'a>(&'a Value);

impl<'a> Format<'a> {
    pub fn new(settings: &'a Value, widget: &'a Value, kind: &str) -> Self {
        Self(
            settings["numberFormat"]
                .get(kind)
                .unwrap_or(&widget["numberFormat"]),
        )
    }

    fn decimals(&self, base: usize) -> usize {
        if self.0["style"] == "whole" {
            0
        } else {
            self.0["decimals"]
                .as_u64()
                .map_or(base, |d| d.min(6) as usize)
        }
    }

    pub fn magnitude(&self, n: f64, base: usize) -> String {
        let places = self.decimals(base);
        // JS toFixed rounds exact decimal ties away from zero. Multiplying a
        // binary float by 2^places is exact. The remaining 5^places is odd,
        // so only half-integers at this step are ties (1.25, but not 1.15).
        let n = if (n.abs() * (1 << places) as f64).fract() == 0.5 {
            n.abs().next_up().copysign(n)
        } else {
            n
        };
        let s = format!("{n:.places$}");
        if self.0["style"] == "compact" && places > 0 {
            s.trim_end_matches('0').trim_end_matches('.').to_string()
        } else {
            s
        }
    }

    pub fn tokens(&self, n: f64, base: usize) -> String {
        if n >= 1_000_000. - 500. / 10_f64.powi(self.decimals(base) as i32) {
            format!("{}M", self.magnitude(n / 1_000_000., 1))
        } else if n >= 1_000. {
            format!("{}k", self.magnitude(n / 1000., base))
        } else {
            n.to_string()
        }
    }

    pub fn bytes(&self, n: f64) -> String {
        let rollover = 1024. - 0.5 / 10_f64.powi(self.decimals(0) as i32);
        for (scale, unit) in [(3, "G"), (2, "M"), (1, "K")] {
            if n >= 1024_f64.powi(scale - 1) * rollover {
                return self.magnitude(n / 1024_f64.powi(scale), usize::from(scale == 3)) + unit;
            }
        }
        format!("{}B", n.max(0.).round())
    }
}

pub fn bar(mode: &str, percent: f64, cursor: Option<f64>) -> String {
    let (width, full, empty) = match mode {
        "slider" | "slider-only" => (10, '▓', '░'),
        "line" => (16, '━', '─'),
        "progress" => (32, '█', '░'),
        _ => (16, '█', '░'),
    };
    let count = (percent.clamp(0., 100.) / 100. * width as f64).round() as usize;
    let mark = cursor.map(|c| ((c.clamp(0., 100.) / 100. * width as f64) as usize).min(width - 1));
    (0..width)
        .map(|i| {
            if Some(i) == mark {
                '│'
            } else if i < count {
                full
            } else {
                empty
            }
        })
        .collect()
}

#[test]
fn round_decimal_ties_like_to_fixed() {
    let f = Format(&Value::Null);
    assert_eq!(f.tokens(2500., 0), "3k");
    assert_eq!(f.magnitude(1.25, 1), "1.3");
    assert_eq!(f.magnitude(1.15, 1), "1.1");
    assert_eq!(f.magnitude(-1.25, 1), "-1.3");
}
