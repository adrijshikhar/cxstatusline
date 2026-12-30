//! Native widget catalog, in picker order.
//!
//! Add a row below with the persisted ID, picker name and category, default
//! color and label, and reusable editor actions. Handle the new Kind in the
//! renderer and any required fact sources, then run the widget parity cases.
//! Old IDs remain distinct so existing settings round-trip without renames.

use serde_json::Value;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct Condition {
    pub key: &'static str,
    pub label: &'static str,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum Action {
    Label,
    Text,
    Symbol,
    Command,
    Hide(&'static [Condition]),
    Precision,
    Brackets,
    LevelColors,
    Fish,
    Width,
    Glyph,
    ChangeSymbols,
    LinkIde,
    Progress,
    Inverse,
    CacheScope,
    Window,
    Remaining,
    Cursor,
    CompactTime,
    Timestamp,
    Hours,
    InvertFill,
    Hour12,
    Weekday,
    Zone,
    Locale,
    Home,
    Segments,
    Link,
    SandboxFormat,
    NerdFont,
    Refresh,
    Preserve,
}
use Action::*;

const NO_GIT: Action = Hide(&[Condition {
    key: "no-git",
    label: "when not in a git repo",
}]);
const ZERO: Action = Hide(&[Condition {
    key: "zero",
    label: "when value is zero",
}]);
const NO_SPEED: Action = Hide(&[Condition {
    key: "no-data",
    label: "when there is no speed data (—)",
}]);
const NO_USAGE: Action = Hide(&[Condition {
    key: "no-data",
    label: "when usage data is unavailable",
}]);
const UNDER_MINUTE: Action = Hide(&[Condition {
    key: "zero",
    label: "when under 1 minute",
}]);
const MERGE_TARGET: Action = Hide(&[Condition {
    key: "merge-target-hidden",
    label: "when merge target is hidden",
}]);

const NUMBER: &[Action] = &[Precision, Label];
const PERCENTAGE: &[Action] = &[Inverse, Progress, Precision, Label];
const TOKENS: &[Action] = &[Precision, ZERO, Label];
const SPEED: &[Action] = &[Window, Precision, NO_SPEED, Label];
const USAGE: &[Action] = &[Progress, Remaining, Precision, NO_USAGE, Cursor];
const TIMER: &[Action] = &[
    Progress,
    CompactTime,
    Timestamp,
    Hours,
    Precision,
    NO_USAGE,
    Hour12,
    Weekday,
    Zone,
    Locale,
    InvertFill,
];

macro_rules! catalog {
    ($($kind:ident, $id:literal, $name:literal, $group:literal, $color:literal, $label:literal, $actions:expr;)*) => {
        #[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
        pub enum Kind { $($kind,)* }

        impl Kind {
            pub const ALL: &'static [Kind] = &[$(Self::$kind,)*];
            pub fn parse(id: &str) -> Option<Self> {
                match id { $($id => Some(Self::$kind),)* _ => None }
            }
            pub fn id(self) -> &'static str { match self { $(Self::$kind => $id,)* } }
            pub fn name(self) -> &'static str { match self { $(Self::$kind => $name,)* } }
            pub fn category(self) -> &'static str { match self { $(Self::$kind => $group,)* } }
            pub fn color(self) -> &'static str { match self { $(Self::$kind => $color,)* } }
            pub fn label(self) -> &'static str { match self { $(Self::$kind => $label,)* } }
            pub(crate) fn actions(self) -> &'static [Action] { match self { $(Self::$kind => $actions,)* } }
        }
    };
}

catalog! {
    Separator, "separator", "Separator", "Layout", "white", "", &[];
    FlexSeparator, "flex-separator", "Flex Separator", "Layout", "white", "", &[];
    Model, "model", "Model", "Core", "cyan", "Model: ", &[Label];
    ThinkingEffort, "thinking-effort", "Thinking Effort", "Core", "magenta", "Thinking: ", &[Brackets, LevelColors, Label];
    GitBranch, "git-branch", "Git Branch", "Git", "magenta", "", &[Fish, Width, Glyph, NO_GIT];
    GitChanges, "git-changes", "Git Changes", "Git", "yellow", "", &[ChangeSymbols, NO_GIT];
    GitReview, "git-review", "Git PR/MR", "Git", "cyan", "PR #", &[Label];
    GitRootDir, "git-root-dir", "Git Root Dir", "Git", "cyan", "", &[LinkIde, Width, NO_GIT];
    ContextBar, "context-bar", "Context Bar", "Context", "blue", "", &[Progress, Precision];
    ContextLength, "context-length", "Context Length", "Context", "brightBlack", "Ctx: ", NUMBER;
    ContextWindow, "context-window", "Context Window", "Context", "brightBlack", "Win: ", NUMBER;
    ContextPercentage, "context-percentage", "Context %", "Context", "blue", "Ctx Used: ", PERCENTAGE;
    ContextPercentageUsable, "context-percentage-usable", "Context % (usable)", "Context", "green", "Ctx(u) Used: ", PERCENTAGE;
    TokensInput, "tokens-input", "Tokens Input", "Tokens", "blue", "In: ", TOKENS;
    TokensOutput, "tokens-output", "Tokens Output", "Tokens", "white", "Out: ", TOKENS;
    TokensCached, "tokens-cached", "Tokens Cached", "Tokens", "cyan", "Cached: ", TOKENS;
    TokensTotal, "tokens-total", "Tokens Total", "Tokens", "cyan", "Total: ", TOKENS;
    CacheHitRate, "cache-hit-rate", "Cache Hit Rate", "Cache", "green", "Cache Hit: ", &[CacheScope, Precision, ZERO, Label];
    InputSpeed, "input-speed", "Input Speed", "Token Speed", "cyan", "In: ", SPEED;
    OutputSpeed, "output-speed", "Output Speed", "Token Speed", "cyan", "Out: ", SPEED;
    TotalSpeed, "total-speed", "Total Speed", "Token Speed", "cyan", "Total: ", SPEED;
    FiveHourUsage, "five-hour-usage", "5h Usage", "Usage", "brightBlue", "", USAGE;
    FiveHourResetTimer, "five-hour-reset-timer", "5h Reset Timer", "Usage", "brightBlue", "", TIMER;
    WeeklyUsage, "weekly-usage", "Weekly Usage", "Usage", "brightBlue", "", USAGE;
    WeeklyResetTimer, "weekly-reset-timer", "Weekly Reset Timer", "Usage", "brightBlue", "", TIMER;
    SessionClock, "session-clock", "Session Clock", "Session", "hex:D19A66", "Session: ", &[UNDER_MINUTE, Label];
    SessionName, "session-name", "Session Name", "Session", "cyan", "Session: ", &[Label];
    ClaudeSessionId, "claude-session-id", "Codex Session ID", "Core", "cyan", "Session ID: ", &[Label];
    CodexSessionId, "codex-session-id", "Codex Session ID", "Core", "cyan", "Session ID: ", &[Label];
    Version, "version", "Version", "Core", "brightBlack", "v", &[Label];
    CurrentWorkingDir, "current-working-dir", "Current Working Dir", "Environment", "blue", "cwd: ", &[Home, Segments, Fish, Link, Glyph, Label];
    SandboxStatus, "sandbox-status", "Sandbox Status", "Core", "green", "", &[SandboxFormat, NerdFont];
    TerminalWidth, "terminal-width", "Terminal Width", "Environment", "brightBlack", "Term: ", &[Label];
    FreeMemory, "free-memory", "Memory Usage", "Environment", "cyan", "Mem: ", NUMBER;
    CustomText, "custom-text", "Custom Text", "Custom", "white", "", &[Text, MERGE_TARGET];
    CustomSymbol, "custom-symbol", "Custom Symbol", "Custom", "white", "", &[Symbol, MERGE_TARGET];
    CustomCommand, "custom-command", "Custom Command", "Custom", "white", "", &[Command, Width, Refresh, Preserve];
}

impl Kind {
    pub fn is_speed(self) -> bool {
        matches!(
            self,
            Self::InputSpeed | Self::OutputSpeed | Self::TotalSpeed
        )
    }
}

fn raw_items(settings: &Value) -> impl Iterator<Item = &Value> {
    settings["lines"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|row| row.as_array().into_iter().flatten())
}

pub(crate) fn items(settings: &Value) -> impl Iterator<Item = (Kind, &Value)> {
    raw_items(settings).filter_map(|item| Some((Kind::parse(item["type"].as_str()?)?, item)))
}

/// Index the settings once for all the fact-source checks on a read.
pub(crate) fn needs(settings: &Value) -> impl Fn(Kind) -> bool {
    let mut present = [false; Kind::ALL.len()];
    for (kind, _) in items(settings) {
        present[kind as usize] = true;
    }
    move |kind| present[kind as usize]
}

/// Executable fields must never survive a widget type change or an unrelated import.
pub(crate) fn clear_command(item: &mut Value) {
    if let Some(fields) = item.as_object_mut() {
        for key in ["commandPath", "timeout", "refreshMs"] {
            fields.remove(key);
        }
    }
}

pub(crate) struct CommandWidget<'a> {
    pub command: &'a str,
    pub refresh_ms: Option<u64>,
    pub timeout_ms: Option<u64>,
}

impl<'a> CommandWidget<'a> {
    pub fn parse(item: &'a Value) -> Option<Self> {
        Some(Self {
            command: item["commandPath"].as_str().filter(|s| !s.is_empty())?,
            refresh_ms: item["refreshMs"]
                .as_i64()
                .map(|ms| ms.clamp(1000, 86_400_000) as u64),
            timeout_ms: item["timeout"].as_i64().map(|ms| ms.clamp(50, 600) as u64),
        })
    }

    // Imported display IDs can repeat. Keep different CLI execution policies in separate slots.
    pub fn key(&self) -> String {
        serde_json::json!([self.command, self.refresh_ms, self.timeout_ms]).to_string()
    }
}

pub(crate) fn commands(settings: &Value) -> impl Iterator<Item = CommandWidget<'_>> {
    raw_items(settings)
        .filter(|item| item["type"] == Kind::CustomCommand.id())
        .filter_map(CommandWidget::parse)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn ids_round_trip_exactly() {
        for &kind in Kind::ALL {
            assert_eq!(Kind::parse(kind.id()), Some(kind));
        }
        assert_eq!(Kind::parse("Model"), None);
        assert_eq!(Kind::parse("model "), None);
        assert_eq!(
            Kind::parse("claude-session-id"),
            Some(Kind::ClaudeSessionId)
        );
        assert_eq!(Kind::parse("codex-session-id"), Some(Kind::CodexSessionId));
    }

    #[test]
    fn command_scan_preserves_order_and_duplicates_but_skips_empty_paths() {
        let settings = json!({"lines":[[{"type":"model","id":"a","commandPath":"ignore"},
        {"type":"custom-command","id":"b","commandPath":"echo","refreshMs":2000}],
        [{"type":"custom-command","id":"c","commandPath":""},
        {"type":"custom-command","id":"d","commandPath":"echo","timeout":120}]]});
        let uses = needs(&settings);
        assert!(uses(Kind::Model) && uses(Kind::CustomCommand) && !uses(Kind::GitChanges));
        let actual: Vec<_> = commands(&settings)
            .map(|w| (w.command, w.refresh_ms, w.timeout_ms))
            .collect();
        assert_eq!(
            actual,
            [("echo", Some(2000), None), ("echo", None, Some(120))]
        );
    }
}
