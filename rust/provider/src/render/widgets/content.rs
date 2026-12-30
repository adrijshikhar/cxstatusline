use super::Widget;
use serde_json::Value;
use unicode_segmentation::UnicodeSegmentation;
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

impl Widget<'_> {
    fn symbol(&self, default: &str) -> String {
        match self.item["character"].as_str().unwrap_or(default) {
            "" => String::new(),
            ch => format!("{ch} "),
        }
    }

    pub(super) fn model(&self) -> Option<String> {
        let name = self.ctx.payload["model"]["name"]
            .as_str()
            .filter(|s| !s.is_empty())?;
        Some(self.label(name.split_once(" (").map_or(name, |(short, _)| short)))
    }

    pub(super) fn effort(&self) -> Option<String> {
        let value = self.ctx.payload["model"]["reasoning"]
            .as_str()
            .filter(|s| !s.is_empty())?;
        Some(effort(
            self.meta,
            &self.label(""),
            value,
            self.ctx.settings["colorLevel"].as_u64().unwrap_or(2),
        ))
    }

    pub(super) fn branch(&self) -> Option<String> {
        let value = self.ctx.facts["git"].get("branch")?;
        let detached = value["detached"].as_str();
        let Some(branch) = value.as_str().or(detached).filter(|s| !s.is_empty()) else {
            return (!self.hide("no-git")).then(|| self.symbol("⎇") + "no git");
        };
        let branch = if self.preview() && !self.item["maxWidth"].is_null() {
            "feature/long-branch-name"
        } else {
            branch.strip_prefix("refs/heads/").unwrap_or(branch)
        };
        let mut text = if self.raw() {
            String::new()
        } else {
            self.symbol("⎇")
        };
        if detached.is_none() && self.flag("fishStyle") {
            text.push_str(&short_branch(branch));
        } else {
            text.push_str(branch);
        }
        Some(clip(&text, self.item, false))
    }

    pub(super) fn changes(&self) -> Option<String> {
        let c = self.ctx.facts["git"].get("changes")?;
        if c.is_null() {
            return (!self.hide("no-git")).then(|| "(no git)".into());
        }
        Some(format!(
            "({}{},{}{})",
            self.meta["symbolInsertions"].as_str().unwrap_or("+"),
            c["additions"],
            self.meta["symbolDeletions"].as_str().unwrap_or("-"),
            c["deletions"]
        ))
    }

    pub(super) fn review(&self) -> Option<String> {
        let pr = self.ctx.payload["git"]["pr"].as_number()?;
        Some(if self.raw() {
            format!("#{pr}")
        } else {
            self.label(&pr.to_string())
        })
    }

    pub(super) fn root(&self) -> Option<String> {
        let root = if self.preview() && !self.item["maxWidth"].is_null() {
            "my-long-repository-name"
        } else if let Some(path) = self.ctx.payload["session"]["project_root"].as_str() {
            path.trim_end_matches(['/', '\\'])
                .rsplit(['/', '\\'])
                .next()?
        } else {
            return (!self.hide("no-git")).then(|| "no git".into());
        };
        Some(clip(root, self.item, false))
    }

    pub(super) fn session_text(&self, key: &str) -> Option<String> {
        self.ctx.payload["session"][key]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(|s| self.label(s))
    }

    pub(super) fn directory(&self) -> Option<String> {
        let path = self.ctx.payload["session"]["cwd"]
            .as_str()
            .filter(|s| !s.is_empty())?;
        let home = if self.preview() {
            Some(std::path::PathBuf::from("/Users/example"))
        } else {
            crate::home()
        };
        let display = crate::render::directory::display(
            path,
            home.as_ref().and_then(|p| p.to_str()),
            self.meta,
        );
        Some(self.symbol("") + &self.label(&display))
    }

    pub(super) fn sandbox(&self) -> Option<String> {
        let active = match self.ctx.payload["session"]["permissions"].as_str()? {
            "read-only" | "workspace-write" => true,
            "danger-full-access" => false,
            _ => return None,
        };
        let value = match (self.meta["format"].as_str(), active) {
            (Some("word" | "text"), true) => "ON",
            (Some("word" | "text"), false) => "OFF",
            (_, true) if self.flag("nerdFont") => "",
            (_, false) if self.flag("nerdFont") => "",
            (_, true) => "●",
            _ => "○",
        };
        Some(if self.raw() {
            value.to_owned()
        } else if self.meta["format"] == "word" {
            format!("Sandbox: {value}")
        } else {
            format!("SB: {value}")
        })
    }

    pub(super) fn command(&self) -> Option<String> {
        let script = self.item["commandPath"].as_str().filter(|s| !s.is_empty());
        if self.preview() {
            let Some(script) = script else {
                return Some("[No command]".into());
            };
            let shown: String = script
                .chars()
                .take(20)
                .filter(|c| !c.is_control())
                .collect();
            let suffix = if script.chars().count() > 20 {
                "..."
            } else {
                ""
            };
            return Some(format!("[cmd: {shown}{suffix}]"));
        }
        script?;
        let result = self.ctx.facts["commands"]
            .get(self.item["id"].as_str()?)
            .unwrap_or(&self.ctx.facts["command"]);
        Some(command(result, self.item))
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
