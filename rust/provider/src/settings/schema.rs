//! The accepted keys, defaults and migrations mirror src/types/Settings.ts.
//! Keep the normalized JSON shape available to both renderer and editor.
use serde_json::{Value, json};

const WIDGETS: &[&str] = &[
    "separator",
    "flex-separator",
    "model",
    "thinking-effort",
    "git-branch",
    "git-changes",
    "git-review",
    "git-root-dir",
    "context-bar",
    "context-length",
    "context-window",
    "context-percentage",
    "context-percentage-usable",
    "tokens-input",
    "tokens-output",
    "tokens-cached",
    "tokens-total",
    "cache-hit-rate",
    "input-speed",
    "output-speed",
    "total-speed",
    "five-hour-usage",
    "five-hour-reset-timer",
    "weekly-usage",
    "weekly-reset-timer",
    "session-clock",
    "session-name",
    "claude-session-id",
    "codex-session-id",
    "version",
    "current-working-dir",
    "sandbox-status",
    "terminal-width",
    "free-memory",
    "custom-text",
    "custom-symbol",
    "custom-command",
];

fn migrate(item: &mut Value) {
    let Some(meta) = item.get_mut("metadata").and_then(Value::as_object_mut) else {
        return;
    };
    let mut hide: Vec<String> = meta
        .remove("hide")
        .and_then(|v| {
            v.as_str().map(|s| {
                s.split(',')
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned)
                    .collect()
            })
        })
        .unwrap_or_default();
    for (flag, key) in [("hideNoGit", "no-git"), ("hideWhenEmpty", "zero")] {
        if meta.remove(flag).is_some_and(|v| v == "true") {
            hide.push(key.into());
        }
    }
    if !hide.is_empty() {
        hide.sort();
        hide.dedup();
        hide.sort_by_key(|s| match s.as_str() {
            "no-git" => 0,
            "zero" => 1,
            _ => 2,
        });
        meta.insert("hide".into(), Value::String(hide.join(",")));
    }
    if meta.is_empty() {
        item.as_object_mut().unwrap().remove("metadata");
    }
}

// Unknown fields are stripped. Invalid values of known fields reject the file.
fn checked(object: &mut Value, validate: impl Fn(&str, &mut Value) -> Option<bool>) -> bool {
    let Some(fields) = object.as_object_mut() else {
        return false;
    };
    let mut valid = true;
    fields.retain(|key, value| match validate(key, value) {
        Some(ok) => {
            valid &= ok;
            true
        }
        None => false,
    });
    valid
}

fn number(v: &Value, min: f64, max: f64) -> bool {
    v.as_f64().is_some_and(|x| (min..=max).contains(&x))
}

fn integer(v: &Value) -> bool {
    v.as_f64()
        .is_some_and(|n| n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0)
}

fn number_format(value: &mut Value) -> bool {
    checked(value, |key, v| {
        Some(match key {
            "style" => matches!(v.as_str(), Some("precise" | "compact" | "whole")),
            "decimals" => integer(v) && number(v, 0.0, 6.0),
            _ => return None,
        })
    })
}

pub(super) fn widget(value: &mut Value, legacy: bool) -> bool {
    if legacy {
        migrate(value);
    }
    value["id"].is_string()
        && value["type"]
            .as_str()
            .is_some_and(|kind| WIDGETS.contains(&kind))
        && checked(value, |key, v| {
            Some(match key {
                "type" | "id" | "color" | "backgroundColor" | "character" | "customText"
                | "customSymbol" | "commandPath" => v.is_string(),
                "bold" | "rawValue" | "preserveColors" | "excludeFromAutoAlign" => v.is_boolean(),
                "dim" => v.is_boolean() || v == "parens",
                "merge" => v.is_boolean() || v == "no-padding",
                "maxWidth" => v.is_number(),
                "timeout" | "refreshMs" => integer(v),
                "metadata" => v
                    .as_object()
                    .is_some_and(|m| m.values().all(Value::is_string)),
                "numberFormat" => number_format(v),
                _ => return None,
            })
        })
}

fn defaults(object: &mut Value, fields: Value) {
    for (k, v) in fields.as_object().unwrap() {
        if object.get(k).is_none() {
            object[k] = v.clone();
        }
    }
}

fn powerline(value: &mut Value) -> bool {
    if !checked(value, |key, v| {
        Some(match key {
            "enabled" | "autoAlign" | "continueThemeAcrossLines" => v.is_boolean(),
            "theme" => v.is_string(),
            "startCaps" | "endCaps" | "separators" => {
                v.as_array().is_some_and(|a| a.iter().all(Value::is_string))
            }
            "separatorInvertBackground" => v
                .as_array()
                .is_some_and(|a| a.iter().all(Value::is_boolean)),
            _ => return None,
        })
    }) {
        return false;
    }
    defaults(
        value,
        json!({"enabled":false, "separators":["\u{e0b0}"], "separatorInvertBackground":[false],
        "startCaps":[],"endCaps":[],"autoAlign":false,"continueThemeAcrossLines":false}),
    );
    true
}

pub fn parse(text: &str) -> Option<Value> {
    let mut value: Value = serde_json::from_str(text).ok()?;
    let legacy = match value.get("version").map(Value::as_f64) {
        Some(Some(3.0)) => false,
        None | Some(Some(2.0)) => true,
        _ => return None,
    };
    value.as_object_mut()?.insert("version".into(), json!(3));
    if value.get("lines").is_none() {
        let bundled: Value =
            serde_json::from_str(include_str!("../../../../src/default-settings.json")).ok()?;
        value["lines"] = bundled["lines"].clone();
    }
    defaults(
        &mut value,
        json!({"flexMode":"full","compactThreshold":60,"colorLevel":2,"defaultPaddingSide":"both",
        "inheritSeparatorColors":false,"globalBold":false,"terminalWidthCacheTtlSeconds":5,"minimalistMode":false,"powerline":{}}),
    );
    checked(&mut value, |key, v| {
        Some(match key {
            "version" => true,
            "lines" => v.as_array_mut().is_some_and(|lines| {
                (1..=3).contains(&lines.len())
                    && lines.iter_mut().all(|line| {
                        line.as_array_mut()
                            .is_some_and(|a| a.iter_mut().all(|w| widget(w, legacy)))
                    })
            }),
            "flexMode" => matches!(
                v.as_str(),
                Some("full" | "full-minus-40" | "full-until-compact")
            ),
            "compactThreshold" => number(v, 1.0, 99.0),
            "colorLevel" => integer(v) && number(v, 0.0, 3.0),
            "defaultSeparator"
            | "defaultPadding"
            | "overrideBackgroundColor"
            | "overrideForegroundColor" => v.is_string(),
            "defaultPaddingSide" => matches!(v.as_str(), Some("both" | "left" | "right")),
            "inheritSeparatorColors" | "globalBold" | "minimalistMode" => v.is_boolean(),
            "terminalWidthCacheTtlSeconds" => number(v, 0.0, 300.0),
            "numberFormat" => checked(v, |key, format| {
                matches!(key, "token" | "speed" | "percent" | "memory")
                    .then(|| number_format(format))
            }),
            "powerline" => powerline(v),
            _ => return None,
        })
    })
    .then_some(value)
}
