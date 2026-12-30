//! Diagnostics use trusted executables and fixed descriptions. In particular,
//! never echo a configured command, its arguments, credentials or RPC errors.
use super::{
    Client, MIN, Paths, Result, STOP, TIMEOUT, VERSION, check_layout, legacy, probe, process,
    registration, version,
};
use semver::Version;
use serde_json::{Value, json};
use std::{fs, path::Path, process::Command, time::Instant};

#[derive(Default)]
struct Report {
    issues: usize,
    warnings: usize,
}

impl Report {
    fn issue(&mut self, problem: &str, fix: &str) {
        self.issues += 1;
        println!("  ✗ {problem}\n    {fix}");
    }

    fn warn(&mut self, note: &str) {
        self.warnings += 1;
        println!("  ! {note}");
    }

    fn daemon(&mut self, bin: &Path) {
        let mut cmd = Command::new(bin);
        cmd.args(["app-server", "daemon", "version"]);
        let Some(info) = process::run(cmd, None, &STOP, Instant::now() + TIMEOUT)
            .filter(|reply| reply.status == Some(0))
            .and_then(|reply| serde_json::from_str::<Value>(&reply.stdout).ok())
        else {
            return;
        };
        let old = info["appServerVersion"]
            .as_str()
            .and_then(|v| Version::parse(v).ok())
            .is_some_and(|v| v < MIN);
        if old {
            self.warn("Codex's background server is older than 0.178.0. Restart it to restore footer data.");
        }
        if info["backend"].is_string() {
            println!(
                "  If a resumed conversation has no footer, run `codex app-server daemon stop` after your work finishes. This can interrupt running work."
            );
        }
    }

    fn registration(&mut self, paths: &Paths, bin: &Path) -> Result<Value> {
        let mut client = Client::open(bin)?;
        let config = registration::config(&mut client, paths)?.effective;
        let server = registration::server(&config);
        let fix = "Run `cxstatusline install` for this Codex home.";
        if registration::feature(&mut client).is_err() {
            self.issue(
                "Codex has no enabled status line feature.",
                "Set `tui_extensions_statusline = true` under [features] in Codex's config.toml.",
            );
        }
        if *registration::selection(&config) != registration::ours() {
            self.issue("cxstatusline is not selected.","Run `cxstatusline install`. If a managed setting overrides it, check tui.status_line_provider with your administrator.");
        }
        if server.is_null() {
            self.issue("The cxstatusline MCP server is not registered.", fix);
        } else if server["enabled"] == false {
            self.issue("The cxstatusline MCP server is switched off.", fix);
        } else if server["args"][0]
            .as_str()
            .is_some_and(|a| a.ends_with(".js"))
        {
            self.issue("Codex still starts the previous JavaScript provider.", fix);
        } else if server["command"].as_str() != paths.staged().to_str()
            || server["args"] != json!(["provider"])
        {
            self.issue(
                "The registered native path or arguments do not match this CLI version.",
                fix,
            );
        } else if !paths.staged().is_file() {
            self.issue("The registered executable is missing.", fix);
        } else if paths.verify_stage().is_err() {
            self.issue("The staged binary or permissions differ from the verified installation.","Check the versioned executable and its directory permissions before running `cxstatusline install`.");
        } else if probe(paths).is_err() {
            self.issue(
                "The verified provider did not return a valid footer.",
                "Reinstall cxstatusline and run `cxstatusline install`.",
            );
        } else {
            println!(
                "  ✓ The registered native executable matches this CLI and renders a sample footer."
            );
            if self.issues == 0 {
                if registration::tool(&mut client).is_ok() {
                    println!("  ✓ Codex sees the footer tool.")
                } else {
                    self.issue("Codex could not use the statusline tool.","Open `/mcp` in Codex to inspect the server, then run `cxstatusline install`.")
                }
            }
        }
        Ok(config)
    }
}

fn cache(folder: &Path) -> Result<usize> {
    if folder.is_symlink() {
        return Err("cache is a symbolic link".into());
    }
    let entries = if folder.try_exists()? {
        fs::read_dir(folder)?
            .filter_map(|e| e.ok())
            .filter(|e| e.path().extension().is_some_and(|ext| ext == "json"))
            .count()
    } else {
        0
    };
    // Probe without creating the cache, leaving files behind, or reading any entries.
    let parent = folder
        .ancestors()
        .find(|p| p.exists())
        .ok_or("missing cache parent")?;
    if !parent.is_dir() || parent.metadata()?.permissions().readonly() {
        return Err("not writable".into());
    }
    drop(tempfile::tempfile_in(parent)?);
    Ok(entries)
}

pub(super) fn run(paths: &mut Paths) -> Result<()> {
    let mut report = Report::default();
    println!("cxstatusline doctor v{VERSION}\n\nCodex and footer");
    let patched = legacy::present(paths);
    if patched {
        report.issue("A patched Codex is still installed.","Run `cxstatusline install` to move to stock Codex or `cxstatusline revert` to remove the patch.");
    }
    match legacy::copies(paths) {
        Ok(copies) if !copies.is_empty() => report.issue(
            "The background server uses a patched copy of Codex.",
            "Run `cxstatusline install` to remove the old copy.",
        ),
        Err(_) => {
            report.warn("Could not check old daemon releases. Check access to the Codex home.")
        }
        _ => {}
    }
    let mut config = Value::Null;
    match legacy::stock(paths, patched) {
        Err(_) => report.issue(
            "Stock Codex was not found.",
            "Install Codex 0.178.0 or later and check PATH.",
        ),
        Ok(bin) => {
            match version(&bin) {
                Ok(v) if v >= MIN => {
                    println!("  ✓ Codex {v}");
                    match report.registration(paths, &bin) {
                        Ok(found) => config = found,
                        Err(_) => report.issue(
                            "Codex could not read its configuration.",
                            "Check config.toml and confirm `codex app-server` starts.",
                        ),
                    }
                }
                Ok(_) => report.issue(
                    "Codex is older than 0.178.0.",
                    "Run `codex update`, then `cxstatusline install`.",
                ),
                Err(_) => report.issue(
                    "Could not read the Codex version.",
                    "Check `codex --version` and reinstall Codex if needed.",
                ),
            }
            report.daemon(&bin)
        }
    }
    println!("\nLayout and command cache");
    registration::use_provider_paths(paths, &config);
    match check_layout(paths, &config) {
        Ok(Some(warning)) => report.warn(&warning),
        Ok(None) if paths.settings.exists() => println!("  ✓ Layout settings are valid."),
        Ok(None) => println!("  ✓ No settings.json. Using the default layout."),
        Err(_) => {
            report.warn("Cannot read valid settings.json. Correct the JSON or restore a backup.")
        }
    }
    match cache(&paths.cache){
        Ok(n)=>println!("  ✓ Command cache is writable ({n} entries)."),
        Err(_)=>report.warn("Cannot read or write the command cache. Check permissions under XDG_CACHE_HOME/cxstatusline/commands.")
    }
    println!(
        "\nSummary: {} issues, {} warnings.",
        report.issues, report.warnings
    );
    if report.issues > 0 {
        return Err("resolve the reported issues and repeat cxstatusline doctor".into());
    }
    Ok(())
}
