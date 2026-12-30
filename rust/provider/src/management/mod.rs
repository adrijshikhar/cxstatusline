//! Manage the native footer in stock Codex.
mod client;
pub(crate) mod files;
pub(crate) mod import;
pub use import::preview;
mod legacy;
mod registration;
pub(crate) use legacy::package_tool;
mod transaction;

use crate::{process, settings, tree};
use client::Client;
use files::Paths;
use semver::Version;
use serde_json::{Value, json};
use std::{
    fs,
    io::{self, IsTerminal, Write},
    path::{Path, PathBuf},
    process::Command,
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
static STOP: AtomicBool = AtomicBool::new(false);
const TIMEOUT: Duration = Duration::from_secs(10);
const VERSION: &str = env!("CXSTATUSLINE_VERSION");
const MIN: Version = Version::new(0, 178, 0);

pub fn has_patched_setup() -> bool {
    Paths::load().is_ok_and(|p| legacy::present(&p))
}

fn approve(question: &str) -> bool {
    if !io::stdin().is_terminal() {
        return false;
    }
    eprint!("{question} [y/N] ");
    let _ = io::stderr().flush();
    let mut input = String::new();
    io::stdin().read_line(&mut input).is_ok()
        && matches!(input.trim().to_ascii_lowercase().as_str(), "yes" | "y")
}

fn version(bin: &Path) -> Result<Version> {
    let mut cmd = Command::new(bin);
    cmd.arg("--version");
    let answer = process::execute(cmd, None, &STOP, Instant::now() + TIMEOUT)
        .map_err(|why| format!("codex --version failed ({why})"))?;
    if answer.status == Some(0)
        && let Some(v) = answer
            .stdout
            .split_whitespace()
            .find_map(|v| Version::parse(v).ok())
    {
        return Ok(v);
    }
    Err("codex --version gave no version. Reinstall Codex".into())
}

// Probe the exact binary that Codex will start. A diagnostic must not run the
// user's custom command widgets or pass credentials to a configured command.
fn probe(paths: &Paths) -> Result<()> {
    let home = tempfile::tempdir()?;
    let root = home.path();
    fs::create_dir(root.join("cxstatusline"))?;
    fs::write(
        root.join("cxstatusline/settings.json"),
        r#"{"version":3,"lines":[[{"id":"0","type":"model"}]]}"#,
    )?;
    let mut cmd = Command::new(paths.staged());
    cmd.arg("provider")
        .current_dir(root)
        .env_clear()
        .env("HOME", root)
        .env("XDG_CONFIG_HOME", root);
    #[cfg(windows)]
    for name in ["SYSTEMROOT", "WINDIR", "TEMP", "TMP"] {
        if let Some(value) = std::env::var_os(name) {
            cmd.env(name, value);
        }
    }
    let mut input = String::new();
    for (id, method) in ["initialize", "tools/list", "resources/read"]
        .iter()
        .enumerate()
    {
        let params = if id == 2 {
            json!({"uri":"ui://cxstatusline/footer","_meta":{"com.openai/codex-statusline-state":{"thread":{"id":"probe","model":{"display_name":"NativeProbe"}}}}})
        } else {
            json!({})
        };
        input.push_str(
            &json!({"jsonrpc":"2.0","id":id,"method":method,"params":params}).to_string(),
        );
        input.push('\n');
    }
    let response = process::execute(cmd, Some(input), &STOP, Instant::now() + TIMEOUT)
        .map_err(|e| format!("staged footer provider probe failed ({e})"))?;
    let messages: Vec<Value> = response
        .stdout
        .lines()
        .map(serde_json::from_str)
        .collect::<std::result::Result<_, _>>()?;
    if response.status != Some(0)
        || messages.len() != 3
        || messages.iter().enumerate().any(|(id, message)| {
            message["jsonrpc"] != "2.0" || message["id"] != id || !message["error"].is_null()
        })
        || messages[2]["result"]["contents"][0]["uri"] != "ui://cxstatusline/footer"
        || messages[2]["result"]["contents"][0]["mimeType"] != "application/json"
        || messages[1]["result"]["tools"][0]["_meta"]["openai/ui"]["entrypoints"]
            != json!([{"type":"statusline","resourceUri":"ui://cxstatusline/footer"}])
        || messages[0]["result"]["serverInfo"] != json!({"name":"cxstatusline","version":VERSION})
        || messages[1]["result"]["tools"][0]["name"] != "statusline"
    {
        return Err("staged provider does not advertise the statusline tool".into());
    }
    let tree: Value = serde_json::from_str(
        messages[2]["result"]["contents"][0]["text"]
            .as_str()
            .ok_or("missing footer")?,
    )?;
    if !tree::within_limits(&tree)
        || tree["children"][0]["children"][0]["children"][0]["children"][0] != "Model: NativeProbe"
    {
        return Err("staged provider did not render the expected footer".into());
    }
    Ok(())
}

fn permit_update(v: &Version, yes: bool) -> Result<()> {
    if !yes && !approve(&format!("Codex {v} is older than {MIN}. Run codex update?")) {
        return Err(format!("Codex {MIN} or later is required. Run `codex update`, then run `cxstatusline install` again.").into());
    }
    Ok(())
}

fn supported(paths: &Paths, yes: bool) -> Result<PathBuf> {
    let mut bin = legacy::stock(paths, false)?;
    let v = version(&bin)?;
    if v < MIN {
        permit_update(&v, yes)?;
        if STOP.load(Ordering::Relaxed) {
            return Err("interrupted".into());
        }
        if !Command::new(&bin).arg("update").status()?.success() {
            return Err("codex update failed".into());
        }
        bin = legacy::stock(paths, false)?;
        if version(&bin)? < MIN {
            return Err(format!("Codex is still older than {MIN}").into());
        }
    }
    Ok(bin)
}

fn may_replace(selected: &Value, yes: bool) -> Result<bool> {
    if yes || selected.is_null() || selected == "default" || *selected == registration::ours() {
        return Ok(true);
    }
    if !io::stdin().is_terminal() {
        return Err(
            "another status line provider is selected. Run cxstatusline install -y to replace it"
                .into(),
        );
    }
    if approve("Replace the current status line provider with cxstatusline?") {
        return Ok(true);
    }
    println!("Installation cancelled.");
    Ok(false)
}

fn install(paths: &Paths, yes: bool) -> Result<()> {
    transaction::preflight(paths)?;
    let mut agreed = None;
    let mut update = false;
    if legacy::present(paths) {
        // Ask while the patched launcher still works. Codex update can replace
        // that launcher, so only start it after restoring the stock installation.
        let own = legacy::stock(paths, true)?;
        let v = version(&own)?;
        if v < MIN {
            permit_update(&v, yes)?;
            update = true;
        }
        if !yes
            && let Ok(before) =
                Client::open(&own).and_then(|mut c| registration::config(&mut c, paths))
        {
            let selected = registration::selection(&before.user);
            if !may_replace(selected, false)? {
                return Ok(());
            }
            agreed = Some(selected.clone());
        }
        paths.stage()?;
        probe(paths)?;
        legacy::undo(paths)?;
    }
    let bin = supported(paths, yes || update)?;
    let before = registration::config(&mut Client::open(&bin)?, paths)?;
    let selected = registration::selection(&before.user);
    if !may_replace(selected, yes || agreed.as_ref() == Some(selected))? {
        return Ok(());
    }
    paths.stage()?;
    probe(paths)?;
    transaction::change(paths, &bin, true, selected)?;
    println!(
        "The footer is on in {}. Start a new Codex conversation to see it.",
        paths.config.display()
    );
    if let Err(e) = legacy::cleanup(paths, Some(&bin)) {
        eprintln!("Warning: {e}")
    }
    if let Err(e) = check_layout(paths, &before.effective) {
        eprintln!("Warning: {e}")
    }
    Ok(())
}

fn check_layout(paths: &Paths, config: &Value) -> Result<()> {
    let source = fs::read_to_string(&paths.settings).or_else(|e| {
        if e.kind() == io::ErrorKind::NotFound {
            Ok("{}".to_owned())
        } else {
            Err(e)
        }
    })?;
    let settings = settings::parse(&source)
        .ok_or("invalid settings.json. Fix the settings or restore a backup")?;
    let count = settings["lines"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|v| v.as_array().is_some_and(|a| !a.is_empty()))
        .count();
    if count == 0 {
        println!("Warning: the layout has no widgets. Add a widget with cxstatusline.")
    }
    if count > 1 && config["tui"]["alternate_screen"] == "never" {
        println!("Warning: tui.alternate_screen is never. Only one of {count} rows is visible.")
    }
    Ok(())
}

fn doctor(paths: &Paths) -> Result<()> {
    if legacy::present(paths) || !legacy::copies(paths)?.is_empty() {
        return Err(
            "a patched Codex is still installed. Run cxstatusline install to move to stock Codex"
                .into(),
        );
    }
    let bin = legacy::stock(paths, false)?;
    let v = version(&bin)?;
    if v < MIN {
        return Err(format!("Codex {MIN} or later is required. Run codex update").into());
    }
    println!("Codex {v}");
    let mut client = Client::open(&bin)?;
    let config = registration::config(&mut client, paths)?;
    registration::confirm(&mut client, &config.effective, &paths.staged())?;
    paths.verify_stage()?;
    probe(paths)?;
    println!("Codex sees the footer tool. The native provider works.");
    check_layout(paths, &config.effective)?;
    if paths.cache.exists() && fs::read_dir(&paths.cache).is_err() {
        eprintln!("Warning: cannot read the command cache.")
    }
    Ok(())
}

fn revert(paths: &Paths) -> Result<()> {
    let config = files::read(&paths.config)?.unwrap_or_default();
    if String::from_utf8_lossy(&config).contains("cxstatusline") {
        let bin = legacy::stock(paths, legacy::present(paths))?;
        let before = registration::config(&mut Client::open(&bin)?, paths)?;
        transaction::change(paths, &bin, false, registration::selection(&before.user))?;
        println!("Removed the cxstatusline registration. Your layout settings are kept.");
    } else {
        let state = paths.state_file()?;
        if state.try_exists()? {
            fs::remove_file(state)?
        }
        println!("No cxstatusline registration to remove.");
    }
    if legacy::present(paths) {
        legacy::undo(paths)?
    }
    legacy::cleanup(paths, None)
}

fn active_install(paths: &Paths) -> Result<Option<PathBuf>> {
    if legacy::present(paths)
        || !files::read(&paths.config)?
            .is_some_and(|bytes| String::from_utf8_lossy(&bytes).contains("cxstatusline"))
    {
        return Ok(None);
    }
    let bin = legacy::stock(paths, false)?;
    let before = registration::config(&mut Client::open(&bin)?, paths)?;
    let active = |v: &Value| {
        *registration::selection(v) == registration::ours()
            && registration::server(v).is_object()
            && registration::server(v)["enabled"] != false
    };
    if active(&before.user) != active(&before.effective) {
        return Err("the effective footer differs from the user configuration. Check managed settings before updating".into());
    }
    Ok(active(&before.user).then_some(bin))
}

pub(crate) fn active() -> Result<bool> {
    Ok(active_install(&Paths::load()?)?.is_some())
}

fn dispatch(args: &[String]) -> Result<()> {
    let paths = Paths::load()?;
    ctrlc::set_handler(|| STOP.store(true, Ordering::Relaxed))?;
    match args.first().map(String::as_str) {
        Some("--internal-update-if-active") if args.len() == 1 => {
            let bin=active_install(&paths)?.ok_or("the selected footer changed during update. Check Codex and run cxstatusline install if needed")?;
            paths.stage()?;
            probe(&paths)?;
            transaction::change(&paths, &bin, true, &registration::ours())
        }
        Some("import") => {
            let args = &args[1..];
            let source = args
                .iter()
                .find(|s| !matches!(s.as_str(), "-y" | "--yes"))
                .unwrap();
            import::run(&paths, source, args.len() > 1)
        }
        Some("install")
            if args[1..]
                .iter()
                .all(|s| matches!(s.as_str(), "-y" | "--yes")) =>
        {
            install(&paths, args.len() > 1)
        }
        Some("doctor") if args.len() == 1 => doctor(&paths).map_err(|e| {
            format!("{e}. Check your Codex installation and run cxstatusline install").into()
        }),
        Some("revert") if args.len() == 1 => revert(&paths),
        _ => Err("expected install [-y], doctor or revert".into()),
    }
}

pub fn run(args: &[String]) -> i32 {
    if let Some((name, flags)) = args.split_first()
        && name == "import"
        && flags != ["--undo"]
    {
        let sources: Vec<_> = flags
            .iter()
            .filter(|s| !matches!(s.as_str(), "-y" | "--yes"))
            .collect();
        if sources.len() != 1 || flags.len() > 2 || sources[0].starts_with('-') && sources[0] != "-"
        {
            eprint!("{}", crate::cli::USAGE);
            return 2;
        }
    }
    match dispatch(args) {
        Ok(()) => 0,
        Err(err) => {
            eprintln!("cxstatusline: {err}");
            if STOP.load(Ordering::Relaxed) { 130 } else { 1 }
        }
    }
}
