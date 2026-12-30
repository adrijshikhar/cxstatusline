use super::{Kind, Widget};
use crate::render::format::{bar, duration, timestamp};

impl Widget<'_> {
    fn mode(&self) -> &str {
        self.meta["display"].as_str().unwrap_or_default()
    }

    fn percent(&self, pct: f64, places: usize) -> String {
        format!("{}%", self.format("percent").magnitude(pct, places))
    }

    fn gauge(&self, pct: f64, cursor: Option<f64>) -> String {
        let mode = self.mode();
        let graphic = bar(mode, pct, cursor);
        match mode {
            "slider-only" => graphic,
            "progress" | "progress-short" => format!("[{graphic}] {}", self.percent(pct, 1)),
            "line" | "slider" => format!("{graphic} {}", self.percent(pct, 1)),
            _ => self.percent(pct, 1),
        }
    }

    pub(super) fn tokens(&self, n: f64, places: usize) -> String {
        self.label(&self.format("token").tokens(n, places))
    }

    pub(super) fn window(&self) -> f64 {
        self.usage()["context_window"]
            .as_f64()
            .filter(|n| *n > 0.)
            .unwrap_or(200_000.)
    }

    pub(super) fn context_length(&self) -> Option<f64> {
        let count = |key: &str| self.usage()[key].as_f64().filter(|n| *n >= 0.);
        count("context_tokens")
            .or_else(|| count("used_tokens"))
            .or_else(|| Some(count("context_used")? * count("context_window").filter(|n| *n > 0.)?))
            .or_else(|| Some(count("input_tokens")? + count("output_tokens")?))
    }

    pub(super) fn context_bar(&self) -> Option<String> {
        let used = if self.preview() {
            50_000.
        } else {
            self.context_length()?
        };
        let size = self.window();
        let pct = (used / size * 100.).clamp(0., 100.);
        let mode = self.mode();
        let graphic = bar(mode, pct, None);
        let wrapped = if matches!(mode, "line" | "slider" | "slider-only") {
            graphic
        } else {
            format!("[{graphic}]")
        };
        let display = if mode == "slider-only" {
            wrapped
        } else {
            let tokens = self.format("token");
            format!(
                "{wrapped} {}/{} ({})",
                tokens.tokens(used, 0),
                tokens.tokens(size, 0),
                self.percent(pct, 0)
            )
        };
        Some(self.with_prefix("Context: ", &display))
    }

    pub(super) fn context_percent(&self) -> Option<String> {
        let usable = self.kind == Kind::ContextPercentageUsable;
        let used = if usable {
            self.context_length()? / (self.window() * 0.8).floor().max(1.)
        } else {
            self.usage()["context_used"]
                .as_f64()
                .or_else(|| Some(self.context_length()? / self.window()))?
        };
        let inverse = self.flag("inverse");
        let prefix = match (usable, inverse) {
            (true, true) => "Ctx(u) Left: ",
            (false, true) => "Ctx Left: ",
            _ => self.kind.label(),
        };
        let pct = if inverse { 1. - used } else { used }.clamp(0., 1.) * 100.;
        let value = if matches!(self.mode(), "slider" | "slider-only") {
            self.gauge(pct, None)
        } else {
            self.percent(pct, 1)
        };
        Some(self.with_prefix(prefix, &value))
    }

    pub(super) fn token_count(&self) -> Option<String> {
        let usage = self.usage();
        let count = match self.kind {
            Kind::TokensInput => usage["input_tokens"].as_f64()?,
            Kind::TokensOutput => usage["output_tokens"].as_f64()?,
            Kind::TokensCached => usage["cached_input_tokens"].as_f64()?,
            Kind::TokensTotal if self.preview() => 30_600.,
            Kind::TokensTotal => {
                usage["input_tokens"].as_f64()? + usage["output_tokens"].as_f64()?
            }
            _ => return None,
        };
        if count == 0. && self.hide("zero") {
            return None;
        }
        Some(self.tokens(
            count,
            usize::from(!self.preview() || self.kind != Kind::TokensCached),
        ))
    }

    pub(super) fn cache_hit(&self) -> Option<String> {
        if self.preview() {
            return Some(self.label(&self.percent(87., 1)));
        }
        let input = self.usage()["input_tokens"].as_f64();
        let cached = self.usage()["cached_input_tokens"].as_f64();
        let rate = input
            .filter(|n| *n > 0.)
            .map_or(0., |n| cached.unwrap_or_default() / n * 100.);
        if rate == 0. && self.hide("zero") {
            return None;
        }
        let text = if input.is_none() && cached.is_none() {
            "n/a".into()
        } else {
            self.percent(rate, 1)
        };
        Some(self.label(&text))
    }

    pub(super) fn speed(&self) -> Option<String> {
        let rate = if self.preview() {
            Some(match self.kind {
                Kind::InputSpeed => 85.2,
                Kind::OutputSpeed => 42.5,
                Kind::TotalSpeed => 127.7,
                _ => return None,
            })
        } else {
            let window = self.meta["windowSeconds"]
                .as_str()
                .and_then(|v| v.parse().ok())
                .unwrap_or(0);
            self.ctx.speed?.rate(self.kind, window)
        };
        let fmt = self.format("speed");
        let text = match rate {
            Some(n) if n >= 1000. => format!("{}k t/s", fmt.magnitude(n / 1000., 1)),
            Some(n) => format!("{} t/s", fmt.magnitude(n, 1)),
            None if self.hide("no-data") => return None,
            None => "—".into(),
        };
        Some(self.label(&text))
    }

    pub(super) fn limit(&self) -> Option<String> {
        let weekly = matches!(self.kind, Kind::WeeklyUsage | Kind::WeeklyResetTimer);
        let reset = matches!(self.kind, Kind::FiveHourResetTimer | Kind::WeeklyResetTimer);
        let (key, title, span, preview_left) = if weekly {
            ("weekly", "Weekly", 604_800_000., 131_400_000)
        } else {
            ("five_hour", "5h", 18_000_000., 9_000_000)
        };
        let limit = &self.usage()[key];
        let when = timestamp(&limit["resets_at"]);
        let left = if self.preview() {
            Some(preview_left)
        } else {
            when.map(|t| t - self.ctx.now)
        };
        if reset
            && !matches!(
                self.mode(),
                "progress" | "progress-short" | "line" | "slider" | "slider-only"
            )
        {
            let text = if self.flag("absolute") {
                crate::render::timestamp::absolute(when?, self.meta)?
            } else {
                duration(left?, self.flag("compact"), weekly && !self.flag("hours"))
            };
            return Some(self.with_prefix(&format!("{title} Reset: "), &text));
        }
        let elapsed = if self.preview() {
            Some(if reset { 10. } else { 50. })
        } else {
            left.map(|ms| 100. - ms as f64 / span * 100.)
        };
        let value = if reset {
            elapsed?
        } else {
            limit["used"].as_f64()? * 100.
        };
        let invert = |p| if self.flag("invert") { 100. - p } else { p };
        let pct = invert(value).clamp(0., 100.);
        let cursor = elapsed.filter(|_| self.flag("cursor")).map(invert);
        let suffix = if reset { " Reset " } else { ": " };
        Some(self.with_prefix(&format!("{title}{suffix}"), &self.gauge(pct, cursor)))
    }

    pub(super) fn clock(&self) -> Option<String> {
        let elapsed = self.ctx.now - timestamp(&self.ctx.payload["session"]["started_at"])?;
        if elapsed < 60_000 && self.hide("zero") {
            return None;
        }
        let value = if elapsed < 60_000 {
            "<1m".into()
        } else {
            duration(elapsed, false, false)
        };
        Some(self.label(&value))
    }

    pub(super) fn memory(&self) -> Option<String> {
        let m = &self.ctx.facts["memory"];
        let fmt = self.format("memory");
        Some(self.label(&format!(
            "{}/{}",
            fmt.bytes(m["used"].as_f64()?),
            fmt.bytes(m["total"].as_f64()?)
        )))
    }
}
