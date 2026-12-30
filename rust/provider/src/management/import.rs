//! Untrusted layouts are normalized and previewed using only sample values.
use super::{Paths, Result, approve, files, settings};
use serde_json::{Value, json};
use std::{
    fs,
    io::{self, IsTerminal, Read},
    path::Path,
};
use time::OffsetDateTime;

pub fn preview(settings: &Value) -> Vec<String> {
    preview_width(
        settings,
        std::env::var("COLUMNS")
            .ok()
            .and_then(|s| s.parse::<u16>().ok())
            .unwrap_or(100),
    )
}
pub(crate) fn preview_width(settings: &Value, width: u16) -> Vec<String> {
    let payload = json!({
        "model":{"name":"Codex","reasoning":"high"},
        "session":{"id":"preview-session-id","thread_title":"my-session","project_root":"/Users/example/Documents/Projects/my-repo","cwd":"/Users/example/Documents/Projects/my-project","permissions":"workspace-write","codex_version":"0.180.0","started_at":"2026-01-01T00:00:00Z"},
        "git":{"pr":42},
        "usage":{"context_window":200000,"context_used":0.093,"context_tokens":18560,"input_tokens":15200,"output_tokens":3400,"cached_input_tokens":12000,
        "five_hour":{"used":0.31,"resets_at":"2026-03-15T08:30:00Z"},"weekly":{"used":0.12,"resets_at":"2026-03-15T08:30:00Z"}}
    });
    let facts = json!({"preview":true,"git":{"branch":"main","changes":{"additions":42,"deletions":10}},"command":{"status":0,"stdout":"sample"},"memory":{"total":17179869184u64,"used":12.4*1024_f64.powi(3)},"width":width});
    crate::render::Renderer::default().ansi(settings, &payload, &facts, OffsetDateTime::UNIX_EPOCH)
}

fn text(source: &str) -> Result<String> {
    let mut text = String::new();
    if source == "-" {
        io::stdin().take(1_000_001).read_to_string(&mut text)?;
    } else if source.trim_start().starts_with('{') {
        text = source.to_string();
    } else {
        let file = Path::new(source);
        if !file.is_file() {
            return Err("layout source is missing or is not a file".into());
        }
        fs::File::open(file)?
            .take(1_000_001)
            .read_to_string(&mut text)?;
    }
    if text.len() > 1_000_000 {
        return Err("the layout is larger than 1 MB".into());
    }
    Ok(text)
}

pub(crate) fn parse(source: &str) -> Result<Value> {
    let raw: Value =
        serde_json::from_str(&text(source)?).map_err(|_| "layout is not valid JSON")?;
    normalize(raw, |kind| {
        println!("Left out unsupported widget {}", json!(kind))
    })
}

pub(crate) fn normalize(mut raw: Value, mut omitted: impl FnMut(&str)) -> Result<Value> {
    if raw["version"].as_f64().is_some_and(|n| n > 3.) {
        return Err("this layout needs a newer cxstatusline".into());
    }
    let rows = raw
        .get_mut("lines")
        .and_then(Value::as_array_mut)
        .filter(|a| (1..=3).contains(&a.len()))
        .ok_or("a layout needs one to three lines")?;
    let mut empty = true;
    for (row, line) in rows.iter_mut().enumerate() {
        let items = line.as_array_mut().ok_or("each line must be an array")?;
        let mut accepted: Vec<Value> = vec![];
        for (index, mut item) in items.drain(..).enumerate() {
            if item.is_string() {
                item = json!({"type":item})
            }
            let Some(kind) = item["type"].as_str().map(str::to_string) else {
                continue;
            };
            if item.get("id").is_none() {
                item["id"] = json!(format!("import-{row}-{index}"))
            }
            if kind != "custom-command" {
                crate::widgets::clear_command(&mut item);
            }
            if !settings::normalized_widget(&mut item) {
                omitted(&kind);
                continue;
            }
            if kind == "separator" && accepted.last().is_none_or(|w| w["type"] == "separator") {
                continue;
            }
            accepted.push(item);
        }
        if accepted.last().is_some_and(|w| w["type"] == "separator") {
            accepted.pop();
        }
        empty &= accepted.is_empty();
        *items = accepted;
    }
    if empty {
        return Err("this layout is empty".into());
    }
    raw["version"] = json!(3);
    settings::parse(&raw.to_string()).ok_or_else(|| "invalid layout settings".into())
}

fn comparable(mut settings: Value) -> Value {
    let rows = settings["lines"].as_array_mut().unwrap();
    while rows
        .last()
        .is_some_and(|a| a.as_array().unwrap().is_empty())
    {
        rows.pop();
    }
    for item in rows.iter_mut().flat_map(|row| row.as_array_mut().unwrap()) {
        item.as_object_mut().unwrap().remove("id");
    }
    settings
}

pub(super) fn run(paths: &Paths, source: &str, yes: bool) -> Result<()> {
    let file = &paths.settings;
    let previous = file.with_extension("json.previous");
    if previous.is_symlink() || previous.is_dir() {
        return Err("refusing redirected settings backup".into());
    }
    let original = files::Original::load(file)?;
    let before = original
        .bytes
        .clone()
        .unwrap_or_else(|| serde_json::to_vec_pretty(&settings::parse("{}").unwrap()).unwrap());
    let undo = source == "--undo";
    let next = if undo {
        files::read(&previous)?.ok_or("there is no earlier footer to go back to")?
    } else {
        let settings = parse(source)?;
        for row in preview(&settings) {
            println!("{row}")
        }
        let mut commands = false;
        for item in settings["lines"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|row| row.as_array().unwrap())
        {
            if item["type"] == "custom-command" {
                commands = true;
                println!(
                    "This footer runs a command on your computer: {}",
                    item["commandPath"]
                );
            }
        }
        if original.bytes.is_some()
            && std::str::from_utf8(&before)
                .ok()
                .and_then(settings::parse)
                .is_some_and(|s| comparable(s) == comparable(settings.clone()))
        {
            println!("You already have this footer. Nothing was changed.");
            return Ok(());
        }
        if commands || !yes {
            if !io::stdin().is_terminal() || source == "-" {
                return Err(if commands {
                    "a footer that runs commands requires confirmation in a terminal"
                } else {
                    "run this in a terminal or add -y"
                }
                .into());
            }
            if !approve("Use this footer? Your current one is saved first.") {
                println!("Nothing was changed.");
                return Ok(());
            }
        }
        format!("{settings:#}\n").into_bytes()
    };
    fs::create_dir_all(file.parent().unwrap())?;
    fs::create_dir_all(original.path.parent().unwrap())?;
    if files::read(&original.path)? != original.bytes || files::resolve(file)? != original.path {
        return Err("settings changed while importing".into());
    }
    // Publish a private backup before replacing the current settings. Preserve
    // the older undo target independently until the replacement has committed.
    let recovery = file.with_extension("json.previous.recovery");
    let prior = files::Original::load(&previous)?;
    if let Some(bytes) = &prior.bytes {
        if recovery.symlink_metadata().is_ok() {
            return Err("inspect settings.json.previous.recovery from an interrupted import before continuing".into());
        }
        files::atomic(&recovery, bytes, None)?;
    }
    let save = (|| -> Result<()> {
        files::atomic(&previous, &before, None)?;
        #[cfg(unix)]
        fs::File::open(file.parent().unwrap())?.sync_all()?;
        if super::STOP.load(std::sync::atomic::Ordering::Relaxed)
            || files::read(&original.path)? != original.bytes
            || files::resolve(file)? != original.path
        {
            return Err("settings changed or import interrupted".into());
        }
        files::atomic(&original.path, &next, None)
    })();
    if save.is_err() && files::read(&previous)?.as_ref() == Some(&before) {
        prior.restore()?
    }
    if prior.bytes.is_some() {
        fs::remove_file(recovery)?
    }
    save?;
    println!("Footer saved. To go back, run cxstatusline import --undo.");
    Ok(())
}
