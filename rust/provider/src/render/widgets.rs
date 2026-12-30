//! One dispatch over the shared catalog. The layout pass owns separators and styling.
mod content;
mod usage;

use super::{format::Format, speed::Session};
use crate::{layout::Rendered, widgets::Kind};
use serde_json::Value;

pub(super) struct Context<'a> {
    pub settings: &'a Value,
    pub payload: &'a Value,
    pub facts: &'a Value,
    pub speed: Option<&'a Session>,
    pub now: i64,
}

struct Widget<'a> {
    ctx: &'a Context<'a>,
    kind: Kind,
    item: &'a Value,
    meta: &'a Value,
}

impl Context<'_> {
    pub fn widget(&self, item: &Value) -> Rendered {
        let kind = item["type"]
            .as_str()
            .and_then(Kind::parse)
            .expect("validated widget");
        let w = Widget {
            ctx: self,
            kind,
            item,
            meta: &item["metadata"],
        };
        Rendered {
            text: w.text().unwrap_or_default(),
            default_color: kind.color(),
            link: w.link(),
            styled: kind == Kind::CustomCommand && item["preserveColors"] == true,
        }
    }
}

impl Widget<'_> {
    fn link(&self) -> Option<String> {
        let (field, mode) = match self.kind {
            Kind::CurrentWorkingDir => ("cwd", self.meta["linkTo"].as_str()?),
            Kind::GitRootDir => ("project_root", self.meta["linkToIDE"].as_str()?),
            _ => return None,
        };
        if self.kind == Kind::GitRootDir && mode == "file" {
            return None;
        }
        super::directory::link(self.ctx.payload["session"][field].as_str()?, mode)
    }

    fn text(&self) -> Option<String> {
        use Kind::*;
        match self.kind {
            Separator | FlexSeparator => None,
            Model => self.model(),
            ThinkingEffort => self.effort(),
            GitBranch => self.branch(),
            GitChanges => self.changes(),
            GitReview => self.review(),
            GitRootDir => self.root(),
            ContextLength => Some(self.tokens(self.context_length()?, 1)),
            ContextWindow => Some(self.tokens(self.window(), 1)),
            ContextBar => self.context_bar(),
            ContextPercentage | ContextPercentageUsable => self.context_percent(),
            TokensInput | TokensOutput | TokensCached | TokensTotal => self.token_count(),
            CacheHitRate => self.cache_hit(),
            InputSpeed | OutputSpeed | TotalSpeed => self.speed(),
            FiveHourUsage | WeeklyUsage | FiveHourResetTimer | WeeklyResetTimer => self.limit(),
            SessionClock => self.clock(),
            SessionName => self.session_text("thread_title"),
            ClaudeSessionId | CodexSessionId => self.session_text("id"),
            Version => self.session_text("codex_version"),
            CurrentWorkingDir => self.directory(),
            SandboxStatus => self.sandbox(),
            TerminalWidth => Some(self.label(&self.ctx.facts["width"].as_u64()?.to_string())),
            FreeMemory => self.memory(),
            CustomText => self.item["customText"].as_str().map(str::to_owned),
            CustomSymbol => self.item["customSymbol"].as_str().map(str::to_owned),
            CustomCommand => self.command(),
        }
    }

    fn preview(&self) -> bool {
        self.ctx.facts["preview"] == true
    }

    fn raw(&self) -> bool {
        self.item["rawValue"] == true || self.ctx.settings["minimalistMode"] == true
    }

    fn flag(&self, key: &str) -> bool {
        self.meta[key] == "true"
    }

    fn hide(&self, key: &str) -> bool {
        self.meta["hide"]
            .as_str()
            .is_some_and(|v| v.split(',').any(|s| s.trim() == key))
    }

    fn label(&self, value: &str) -> String {
        self.with_prefix(self.kind.label(), value)
    }

    fn with_prefix(&self, fallback: &str, value: &str) -> String {
        if self.raw() {
            value.to_owned()
        } else {
            format!("{}{value}", self.meta["label"].as_str().unwrap_or(fallback))
        }
    }

    fn format(&self, kind: &str) -> Format<'_> {
        Format::new(self.ctx.settings, self.item, kind)
    }

    fn usage(&self) -> &Value {
        &self.ctx.payload["usage"]
    }
}
