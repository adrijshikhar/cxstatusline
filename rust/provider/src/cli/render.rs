use super::{cache, home, payload};
use crate::{
    git::{self, Query},
    render::Renderer,
    settings, text,
};
use serde_json::{Value, json};
use std::{
    env, fs,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
    time::{Duration, Instant},
};
use time::OffsetDateTime;

fn load(file: &Path) -> Value {
    let defaults = || settings::parse("{}").unwrap();
    let error = match fs::read_to_string(file) {
        Ok(input) => {
            if let Some(settings) = settings::parse(&input) {
                return settings;
            }
            if serde_json::from_str::<&serde_json::value::RawValue>(&input).is_ok() {
                "is not in a valid format"
            } else {
                "is not valid JSON"
            }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            let settings = defaults();
            let write = || -> io::Result<()> {
                let dir = file.parent().unwrap();
                fs::create_dir_all(dir)?;
                let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
                writeln!(tmp, "{settings:#}")?;
                tmp.persist_noclobber(file)?;
                Ok(())
            };
            if write().is_ok() {
                return settings;
            }
            "could not be written"
        }
        _ => "could not be read",
    };
    eprintln!("cxstatusline: settings.json {error}; using defaults");
    defaults()
}

fn width() -> Option<usize> {
    [
        env::var("CXSTATUSLINE_WIDTH").or_else(|_| env::var("CCSTATUSLINE_WIDTH")),
        env::var("COLUMNS"),
    ]
    .into_iter()
    .flatten()
    .filter_map(|s| {
        s.trim_start()
            .trim_start_matches('+')
            .chars()
            .take_while(char::is_ascii_digit)
            .collect::<String>()
            .parse::<usize>()
            .ok()
    })
    .find(|n| *n > 0)
}

fn format(input: &str) -> Result<String, String> {
    let payload = payload::parse_payload(input)?;
    let home = home().map_err(|e| format!("unexpected error: Error: {e}"))?;
    let dir = env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".config"));
    let settings = load(&dir.join("cxstatusline/settings.json"));
    let needs = |kind: &str| {
        settings["lines"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|r| r.as_array().unwrap())
            .any(|w| w["type"] == kind)
    };
    let mut facts = json!({"width":width(),"git":{"branch":payload["git"]["branch"],"changes":payload["git"]["changes"]}});
    let session = &payload["session"];
    if let Some(cwd) = session["cwd"]
        .as_str()
        .or_else(|| session["project_root"].as_str())
        .filter(|s| !s.is_empty())
    {
        let lookup = |kind| {
            git::lookup(
                Path::new(cwd),
                kind,
                &AtomicBool::new(false),
                Instant::now() + Duration::from_secs(1),
            )
        };
        if needs("git-branch") && facts["git"]["branch"].is_null() {
            facts["git"]["branch"] = lookup(Query::Branch).unwrap_or_default();
        }
        if needs("git-changes")
            && let Some(counts) = lookup(Query::Changes).filter(|c| !c.is_null())
        {
            facts["git"]["changes"] = counts;
        }
    }
    if needs("free-memory")
        && let Ok(mut system) = sysinfo::System::new()
    {
        system.refresh_memory();
        let total = system.total_memory();
        facts["memory"] =
            json!({"total":total,"used":total.saturating_sub(system.available_memory())});
    }
    if needs("custom-command") {
        let mut raw = serde_json::from_str::<Value>(input).unwrap_or_else(|_| payload.clone());
        if facts["width"].is_number() {
            raw["terminal_width"] = facts["width"].clone();
        }
        facts["commands"] = cache::answers(
            &settings,
            session["cwd"].as_str().unwrap_or_default(),
            &raw.to_string(),
        );
    }
    let lines = Renderer::default().ansi(&settings, &payload, &facts, OffsetDateTime::now_utc());
    let mut out = String::new();
    for line in lines {
        text::sanitize(&mut out, &line, true, false);
        out.push('\n');
    }
    Ok(out)
}

pub(super) fn run(input: &str) -> i32 {
    match format(input) {
        Ok(rows) => {
            print!("{rows}");
            0
        }
        Err(message) => {
            eprintln!("cxstatusline: {message}");
            2
        }
    }
}
