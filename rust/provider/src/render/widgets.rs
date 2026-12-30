use super::{
    format::{Format, bar, duration, timestamp},
    speed::Session,
};
use crate::layout::Rendered;
use serde_json::Value;
use unicode_segmentation::UnicodeSegmentation;

pub(super) struct Context<'a> {
    pub settings: &'a Value,
    pub payload: &'a Value,
    pub facts: &'a Value,
    pub speed: Option<&'a Session>,
    pub now: i64,
}

fn color(kind: &str) -> &'static str {
    match kind {
        "model" | "git-review" | "git-root-dir" | "tokens-cached" | "tokens-total"
        | "input-speed" | "output-speed" | "total-speed" | "session-name" | "claude-session-id"
        | "codex-session-id" | "free-memory" => "cyan",
        "context-length" | "context-window" | "terminal-width" | "version" => "brightBlack",
        "thinking-effort" | "git-branch" => "magenta",
        "git-changes" => "yellow",
        "context-bar" | "context-percentage" | "tokens-input" | "current-working-dir" => "blue",
        "context-percentage-usable" | "cache-hit-rate" | "sandbox-status" => "green",
        "session-clock" => "hex:D19A66",
        "five-hour-usage" | "five-hour-reset-timer" | "weekly-usage" | "weekly-reset-timer" => {
            "brightBlue"
        }
        _ => "white",
    }
}

fn short_branch(path: &str) -> String {
    let mut parts: Vec<_> = path.split('/').filter(|s| !s.is_empty()).collect();
    let n = parts.len().saturating_sub(1).max(1);
    for part in parts.iter_mut().take(n) {
        *part = part.graphemes(true).next().unwrap_or("");
    }
    parts.join("/")
}

fn effort(meta: &Value, label: &str, value: &str, level: u64) -> String {
    let clean = |s: &str| {
        let mut safe = String::new();
        crate::text::sanitize(&mut safe, s, true, false);
        clip(&safe, &Value::Null, false)
    };
    let brackets = meta["brackets"]
        .as_str()
        .filter(|s| matches!(*s, "()" | "[]" | "{}" | "<>"))
        .unwrap_or("");
    let (open, close) = brackets.split_at(brackets.len() / 2);
    let key = value.to_ascii_lowercase();
    let default = match key.as_str() {
        "low" => "brightBlack",
        "medium" => "green",
        "high" => "yellow",
        "xhigh" if level == 1 => "brightMagenta",
        "xhigh" => "ansi256:208",
        "max" => "red",
        _ => "",
    };
    let code = if meta["levelColors"] == "true" && !default.is_empty() {
        let color = meta[format!("levelColor.{key}")]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or(default);
        crate::layout::color_code(color, level)
    } else {
        String::new()
    };
    let paint = |s: &str, active: bool| {
        if active && !s.is_empty() && !code.is_empty() {
            format!("{code}{s}\x1b[39m")
        } else {
            s.to_owned()
        }
    };
    let brackets = meta["bracketColor"] != "widget";
    paint(open, brackets) + &clean(label) + &paint(&clean(value), true) + &paint(close, brackets)
}

// Only sanitized SGR may occur in a styled command. Measure whole graphemes
// even when an escape lies inside a cluster, then cut the original by byte offset.
fn clip(text: &str, item: &Value, styled: bool) -> String {
    use unicode_width::UnicodeWidthStr;
    let mut visible = String::new();
    let mut escapes = Vec::new();
    let mut rest = text;
    while let Some((prefix, tail)) = rest.split_once("\x1b[") {
        let Some((code, suffix)) = tail.split_once('m') else {
            break;
        };
        visible.push_str(prefix);
        escapes.push((visible.len(), code.len() + 3));
        rest = suffix;
    }
    visible.push_str(rest);
    let Some(limit) = item["maxWidth"]
        .as_u64()
        .filter(|n| *n > 0)
        .map(|n| n as usize)
        .filter(|n| visible.width() > *n)
    else {
        return if styled { text.to_owned() } else { visible };
    };
    if limit <= 3 {
        return ".".repeat(limit);
    }
    let mut width = 0;
    let mut end = 0;
    for g in visible.graphemes(true) {
        width += g.width();
        if width > limit - 3 {
            break;
        }
        end += g.len();
    }
    if styled {
        let skipped = escapes
            .iter()
            .filter(|(offset, _)| *offset < end)
            .map(|(_, n)| n)
            .sum::<usize>();
        if skipped > 0 {
            return format!("{}...\x1b[0m", &text[..end + skipped]);
        }
    }
    format!("{}...", &visible[..end])
}

fn command(result: &Value, item: &Value) -> String {
    match result["errorCode"].as_str() {
        Some("BUDGET") => return "[Budget]".into(),
        Some("ETIMEDOUT") => return "[Timeout]".into(),
        Some("ENOBUFS") => return "[Error]".into(),
        Some("ENOENT") => return "[Cmd not found]".into(),
        Some("EACCES") => return "[Permission denied]".into(),
        _ => {}
    }
    if result.is_null() {
        return "[Loading]".into();
    }
    if result["timedOut"] == true {
        return "[Timeout]".into();
    }
    if let Some(signal) = result["signal"].as_str() {
        return format!("[Signal: {signal}]");
    }
    match result["status"].as_i64() {
        None => "[Error]".into(),
        Some(127) => "[Cmd not found]".into(),
        Some(0) => result["stdout"]
            .as_str()
            .unwrap_or_default()
            .lines()
            .find_map(|line| {
                let mut clean = String::new();
                crate::text::sanitize(&mut clean, line.trim(), true, false);
                if clip(&clean, &Value::Null, false).trim().is_empty() {
                    return None;
                }
                Some(clip(&clean, item, item["preserveColors"] == true))
            })
            .unwrap_or_default(),
        Some(code) => format!("[Exit: {code}]"),
    }
}

impl Context<'_> {
    pub fn widget(&self, item: &Value) -> Rendered {
        let kind = item["type"].as_str().unwrap_or_default();
        Rendered {
            text: self.text(kind, item).unwrap_or_default(),
            default_color: color(kind),
            link: if kind == "current-working-dir" {
                item["metadata"]["linkTo"].as_str().and_then(|mode| {
                    super::directory::link(self.payload["session"]["cwd"].as_str()?, mode)
                })
            } else {
                None
            },
            styled: kind == "custom-command" && item["preserveColors"] == true,
        }
    }

    fn text(&self, kind: &str, item: &Value) -> Option<String> {
        let preview = self.facts["preview"] == true;
        let meta = &item["metadata"];
        let session = &self.payload["session"];
        let model = &self.payload["model"];
        let usage = &self.payload["usage"];
        let git = &self.facts["git"];
        let raw = item["rawValue"] == true || self.settings["minimalistMode"] == true;
        let label = |default: &str, value: &str| {
            if raw {
                value.to_owned()
            } else {
                format!("{}{value}", meta["label"].as_str().unwrap_or(default))
            }
        };
        let flag = |k: &str| meta[k] == "true";
        let hide = |key: &str| {
            meta["hide"]
                .as_str()
                .is_some_and(|v| v.split(',').any(|s| s.trim() == key))
        };
        let fmt = |kind| Format::new(self.settings, item, kind);
        let tokens = fmt("token");
        let percent = |value: f64, places| format!("{}%", fmt("percent").magnitude(value, places));
        let size = usage["context_window"]
            .as_f64()
            .filter(|v| *v > 0.)
            .unwrap_or(200_000.);
        let count = |key: &str| usage[key].as_f64().filter(|n| *n >= 0.);
        let context_length = count("context_tokens")
            .or_else(|| count("used_tokens"))
            .or_else(|| Some(count("context_used")? * count("context_window").filter(|n| *n > 0.)?))
            .or_else(|| Some(count("input_tokens")? + count("output_tokens")?));
        let mode = meta["display"].as_str().unwrap_or_default();
        let symbol = |default: &str| {
            let s = item["character"].as_str().unwrap_or(default);
            if s.is_empty() {
                String::new()
            } else {
                format!("{s} ")
            }
        };
        let session_text = |key: &str, prefix: &str| {
            session[key]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(|s| label(prefix, s))
        };
        Some(match kind {
            "model" => {
                let name = model["name"].as_str().filter(|s| !s.is_empty())?;
                label(
                    "Model: ",
                    name.split_once(" (").map_or(name, |(short, _)| short),
                )
            }
            "thinking-effort" => effort(
                meta,
                &label("Thinking: ", ""),
                model["reasoning"].as_str().filter(|s| !s.is_empty())?,
                self.settings["colorLevel"].as_u64().unwrap_or(2),
            ),
            "git-branch" => {
                let value = git.get("branch")?;
                let detached = value["detached"].as_str();
                let branch = value.as_str().or(detached).filter(|s| !s.is_empty());
                if branch.is_none() && hide("no-git") {
                    return None;
                }
                let value = if preview && !item["maxWidth"].is_null() {
                    "feature/long-branch-name"
                } else {
                    branch.unwrap_or("no git")
                };
                let value = value.strip_prefix("refs/heads/").unwrap_or(value);
                let prefix = if raw && branch.is_some() {
                    String::new()
                } else {
                    symbol("⎇")
                };
                if branch.is_none() {
                    return Some(prefix + "no git");
                }
                clip(
                    &(prefix
                        + &if detached.is_some() || !flag("fishStyle") {
                            value.to_owned()
                        } else {
                            short_branch(value)
                        }),
                    item,
                    false,
                )
            }
            "git-changes" => {
                let c = git.get("changes")?;
                if c.is_null() {
                    return (!hide("no-git")).then(|| "(no git)".into());
                }
                format!(
                    "({}{},{}{})",
                    meta["symbolInsertions"].as_str().unwrap_or("+"),
                    c["additions"],
                    meta["symbolDeletions"].as_str().unwrap_or("-"),
                    c["deletions"]
                )
            }
            "git-review" => {
                let pr = self.payload["git"]["pr"].as_number()?;
                if raw {
                    format!("#{pr}")
                } else {
                    label("PR #", &pr.to_string())
                }
            }
            "git-root-dir" if preview && !item["maxWidth"].is_null() => {
                clip("my-long-repository-name", item, false)
            }
            "git-root-dir" => match session["project_root"].as_str() {
                Some(s) => clip(
                    s.trim_end_matches(['/', '\\']).rsplit(['/', '\\']).next()?,
                    item,
                    false,
                ),
                None if !hide("no-git") => "no git".into(),
                _ => return None,
            },
            "context-window" => label("Win: ", &tokens.tokens(size, 1)),
            "context-length" => label("Ctx: ", &tokens.tokens(context_length?, 1)),
            "context-bar" => {
                let used = if preview { 50000. } else { context_length? };
                let pct = (used / size * 100.).clamp(0., 100.);
                let graphic = bar(mode, pct, None);
                let wrapped = if matches!(mode, "line" | "slider" | "slider-only") {
                    graphic
                } else {
                    format!("[{graphic}]")
                };
                let display = if mode == "slider-only" {
                    wrapped
                } else {
                    format!(
                        "{wrapped} {}/{} ({})",
                        tokens.tokens(used, 0),
                        tokens.tokens(size, 0),
                        percent(pct, 0)
                    )
                };
                label("Context: ", &display)
            }
            "context-percentage" | "context-percentage-usable" => {
                let usable = kind.ends_with("-usable");
                let used = if usable {
                    context_length? / (size * 0.8).floor().max(1.)
                } else {
                    usage["context_used"]
                        .as_f64()
                        .or_else(|| Some(context_length? / size))?
                };
                let inverse = flag("inverse");
                let prefix = match (usable, inverse) {
                    (true, true) => "Ctx(u) Left: ",
                    (true, false) => "Ctx(u) Used: ",
                    (false, true) => "Ctx Left: ",
                    _ => "Ctx Used: ",
                };
                let pct = if inverse { 1. - used } else { used }.clamp(0., 1.) * 100.;
                let value = match mode {
                    "slider" => format!("{} {}", bar(mode, pct, None), percent(pct, 1)),
                    "slider-only" => bar(mode, pct, None),
                    _ => percent(pct, 1),
                };
                label(prefix, &value)
            }
            "tokens-input" | "tokens-output" | "tokens-cached" | "tokens-total" => {
                let (prefix, count) = match kind {
                    "tokens-input" => ("In: ", usage["input_tokens"].as_f64()?),
                    "tokens-output" => ("Out: ", usage["output_tokens"].as_f64()?),
                    "tokens-cached" => ("Cached: ", usage["cached_input_tokens"].as_f64()?),
                    _ if preview => ("Total: ", 30600.),
                    _ => (
                        "Total: ",
                        usage["input_tokens"].as_f64()? + usage["output_tokens"].as_f64()?,
                    ),
                };
                if count == 0. && hide("zero") {
                    return None;
                }
                label(
                    prefix,
                    &tokens.tokens(count, usize::from(!preview || kind != "tokens-cached")),
                )
            }
            "cache-hit-rate" if preview => label("Cache Hit: ", &percent(87., 1)),
            "cache-hit-rate" => {
                let input = usage["input_tokens"].as_f64();
                let cached = usage["cached_input_tokens"].as_f64();
                let rate = input
                    .filter(|n| *n > 0.)
                    .map_or(0., |n| cached.unwrap_or_default() / n * 100.);
                if rate == 0. && hide("zero") {
                    return None;
                }
                let text = if input.is_none() && cached.is_none() {
                    "n/a".into()
                } else {
                    percent(rate, 1)
                };
                label("Cache Hit: ", &text)
            }
            "input-speed" | "output-speed" | "total-speed" => {
                let window = meta["windowSeconds"]
                    .as_str()
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(0);
                let prefix = match kind {
                    "input-speed" => "In: ",
                    "output-speed" => "Out: ",
                    _ => "Total: ",
                };
                let rate = if preview {
                    Some(match kind {
                        "input-speed" => 85.2,
                        "output-speed" => 42.5,
                        _ => 127.7,
                    })
                } else {
                    self.speed?.rate(kind, window)
                };
                let value = match rate {
                    Some(rate) if rate >= 1000. => {
                        format!("{}k t/s", fmt("speed").magnitude(rate / 1000., 1))
                    }
                    Some(rate) => format!("{} t/s", fmt("speed").magnitude(rate, 1)),
                    None if hide("no-data") => return None,
                    None => "—".into(),
                };
                label(prefix, &value)
            }
            "five-hour-usage" | "weekly-usage" | "five-hour-reset-timer" | "weekly-reset-timer" => {
                let weekly = kind.starts_with("weekly");
                let reset = kind.ends_with("timer");
                let limit = &usage[if weekly { "weekly" } else { "five_hour" }];
                let span = if weekly { 604_800_000. } else { 18_000_000. };
                let left = if preview {
                    Some(if weekly { 131_400_000 } else { 9_000_000 })
                } else {
                    timestamp(&limit["resets_at"]).map(|t| t - self.now)
                };
                let title = if weekly { "Weekly" } else { "5h" };
                if reset
                    && !matches!(
                        mode,
                        "progress" | "progress-short" | "line" | "slider" | "slider-only"
                    )
                {
                    let value = if flag("absolute") {
                        super::timestamp::absolute(timestamp(&limit["resets_at"])?, meta)?
                    } else {
                        duration(left?, flag("compact"), weekly && !flag("hours"))
                    };
                    return Some(label(&format!("{title} Reset: "), &value));
                }
                let elapsed = if preview {
                    Some(if reset { 10. } else { 50. })
                } else {
                    left.map(|ms| 100. - ms as f64 / span * 100.)
                };
                let value = if reset {
                    elapsed?
                } else {
                    limit["used"].as_f64()? * 100.
                };
                let pct = if flag("invert") { 100. - value } else { value }.clamp(0., 100.);
                let cursor = elapsed
                    .filter(|_| flag("cursor"))
                    .map(|p| if flag("invert") { 100. - p } else { p });
                let graphic = bar(mode, pct, cursor);
                let text = match mode {
                    "slider-only" => graphic,
                    "progress" | "progress-short" => format!("[{graphic}] {}", percent(pct, 1)),
                    "line" | "slider" => {
                        format!("{graphic} {}", percent(pct, 1))
                    }
                    _ => percent(pct, 1),
                };
                label(
                    &format!("{title}{}", if reset { " Reset " } else { ": " }),
                    &text,
                )
            }
            "session-clock" => {
                let elapsed = self.now - timestamp(&session["started_at"])?;
                if elapsed < 60_000 && hide("zero") {
                    return None;
                }
                let value = if elapsed < 60_000 {
                    "<1m".into()
                } else {
                    duration(elapsed, false, false)
                };
                label("Session: ", &value)
            }
            "session-name" => session_text("thread_title", "Session: ")?,
            "claude-session-id" | "codex-session-id" => session_text("id", "Session ID: ")?,
            "version" => session_text("codex_version", "v")?,
            "current-working-dir" => {
                let path = session["cwd"].as_str().filter(|s| !s.is_empty())?;
                let home = if self.facts["preview"] == true {
                    Some(std::path::PathBuf::from("/Users/example"))
                } else {
                    crate::home()
                };
                symbol("")
                    + &label(
                        "cwd: ",
                        &super::directory::display(
                            path,
                            home.as_ref().and_then(|p| p.to_str()),
                            meta,
                        ),
                    )
            }
            "sandbox-status" => {
                let active = match session["permissions"].as_str()? {
                    "read-only" | "workspace-write" => true,
                    "danger-full-access" => false,
                    _ => return None,
                };
                let value = match (meta["format"].as_str(), active) {
                    (Some("word" | "text"), true) => "ON",
                    (Some("word" | "text"), false) => "OFF",
                    (_, true) if flag("nerdFont") => "",
                    (_, false) if flag("nerdFont") => "",
                    (_, true) => "●",
                    _ => "○",
                };
                if raw {
                    value.to_owned()
                } else if meta["format"] == "word" {
                    format!("Sandbox: {value}")
                } else {
                    format!("SB: {value}")
                }
            }
            "terminal-width" => label("Term: ", &self.facts["width"].as_u64()?.to_string()),
            "free-memory" => {
                let m = &self.facts["memory"];
                let f = fmt("memory");
                label(
                    "Mem: ",
                    &format!(
                        "{}/{}",
                        f.bytes(m["used"].as_f64()?),
                        f.bytes(m["total"].as_f64()?)
                    ),
                )
            }
            "custom-text" => item["customText"].as_str()?.into(),
            "custom-symbol" => item["customSymbol"].as_str()?.into(),
            "custom-command" if preview => {
                match item["commandPath"].as_str().filter(|s| !s.is_empty()) {
                    Some(command) => {
                        let shown: String = command
                            .chars()
                            .take(20)
                            .filter(|c| !c.is_control())
                            .collect();
                        let suffix = if command.chars().count() > 20 {
                            "..."
                        } else {
                            ""
                        };
                        format!("[cmd: {shown}{suffix}]")
                    }
                    None => "[No command]".into(),
                }
            }
            "custom-command" => {
                item["commandPath"].as_str().filter(|s| !s.is_empty())?;
                command(
                    self.facts["commands"]
                        .get(item["id"].as_str()?)
                        .unwrap_or(&self.facts["command"]),
                    item,
                )
            }
            _ => return None,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn effort_strips_injected_escapes_and_honors_overrides() {
        let meta = json!({"levelColors":"true","brackets":"<>","bracketColor":"widget","levelColor.high":"green"});
        assert_eq!(
            effort(&meta, "\x1b[31mT: ", "HIGH", 1),
            "<T: \x1b[32mHIGH\x1b[39m>"
        );
        assert_eq!(effort(&meta, "", "\x1b[31mcustom", 2), "<custom>");
        assert_eq!(effort(&meta, "", "low", 0), "<low>");
        assert_eq!(effort(&json!({"brackets":"🙂"}), "", "low", 2), "low");
    }
    #[test]
    fn only_successful_commands_are_clipped_and_styles_can_be_removed() {
        let item = json!({"maxWidth":5,"commandPath":"example"});
        let answer = json!({"status":0,"stdout":"\n \u{001b}[31mfoo bar\u{001b}[0m  \nnext"});
        assert_eq!(command(&answer, &item), "fo...");
        assert_eq!(command(&json!({"status":127}), &item), "[Cmd not found]");
        assert_eq!(clip("⎇ branch", &item, false), "⎇ ...");
        assert_eq!(clip("👨‍💻 foo", &item, false), "👨‍💻...");
        assert_eq!(clip("\x1b[31mfoo bar", &item, true), "\x1b[31mfo...\x1b[0m");
    }
}
