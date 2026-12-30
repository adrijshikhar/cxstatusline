//! The registry check is read-only. Only a bare update can invoke an installer.
use crate::process;
use semver::Version;
use std::{
    env, fs,
    path::Path,
    process::Command,
    sync::atomic::AtomicBool,
    time::{Duration, Instant},
};

fn latest(curl: &Path) -> Option<String> {
    let mut cmd = Command::new(curl);
    cmd.args([
        "-q",
        "--fail",
        "--silent",
        "--max-time",
        "5",
        "--header",
        "Accept: application/json",
        "https://registry.npmjs.org/cxstatusline/latest",
    ]);
    let answer = process::run(
        cmd,
        None,
        &AtomicBool::new(false),
        Instant::now() + Duration::from_secs(5),
    )?;
    if answer.status != Some(0) {
        return None;
    }
    let data: serde_json::Value = serde_json::from_str(&answer.stdout).ok()?;
    Some(data["version"].as_str()?.to_owned())
}

fn install(cmd: &str, args: &[&str], error: &str) -> bool {
    let program = if matches!(cmd, "npm" | "pnpm" | "bun") {
        crate::management::package_tool(cmd)
    } else {
        process::executable(cmd)
    };
    let Some(program) = program else {
        eprintln!("{error}. {cmd} was not found on PATH.");
        return false;
    };
    execute(&program, args, error)
}

fn execute(program: &Path, args: &[&str], error: &str) -> bool {
    let answer = Command::new(program).args(args).output();
    let message = match answer {
        Ok(out) if out.status.success() => return true,
        Ok(out) => String::from_utf8_lossy(if out.stderr.is_empty() {
            &out.stdout
        } else {
            &out.stderr
        })
        .into_owned(),
        Err(e) => e.to_string(),
    };
    eprintln!("{error}:\n{message}");
    false
}

fn checkout(dir: &Path) -> i32 {
    let path = dir.to_string_lossy();
    println!("Updating cxstatusline from git repository at {path}...");
    if !install(
        "git",
        &["-C", &path, "pull", "origin", "main"],
        "Failed to update cxstatusline via git pull",
    ) || !install(
        "bun",
        &["install", "--cwd", &path, "--frozen-lockfile"],
        "Failed to run bun install in repo",
    ) || !install(
        "cargo",
        &[
            "build",
            "--locked",
            "--release",
            "--manifest-path",
            &dir.join("rust/provider/Cargo.toml").to_string_lossy(),
        ],
        "Failed to build cxstatusline in repo",
    ) || !install(
        "bun",
        &["run", "--cwd", &path, "build"],
        "Failed to build cxstatusline in repo",
    ) {
        return 1;
    }
    0
}

fn project(binary: &Path) -> Option<&Path> {
    if binary.components().any(|p| p.as_os_str() == "node_modules") {
        return None;
    }
    binary.ancestors().skip(1).take(5).find(|dir| {
        dir.join(".git").exists()
            && dir.join("rust/provider/Cargo.toml").is_file()
            && fs::read(dir.join("package.json"))
                .ok()
                .and_then(|s| serde_json::from_slice::<serde_json::Value>(&s).ok())
                .is_some_and(|pkg| pkg["name"] == "cxstatusline")
    })
}

fn verify(binary: &Path, tag: &str, active: bool) -> bool {
    let mut cmd = Command::new(binary);
    cmd.arg("--version");
    let answer = process::run(
        cmd,
        None,
        &AtomicBool::new(false),
        Instant::now() + Duration::from_secs(5),
    );
    if !answer
        .is_some_and(|r| r.status == Some(0) && r.stdout.trim() == format!("cxstatusline {tag}"))
    {
        eprintln!(
            "Could not verify cxstatusline {tag} at {}. Check your installation before running cxstatusline install.",
            binary.display()
        );
        return false;
    }
    !active
        || Command::new(binary)
            .arg("--internal-update-if-active")
            .status()
            .is_ok_and(|status| status.success())
}

// Resolve the real cellar even when invoked through a Homebrew symlink.
// The stable opt link must point at this installation before the upgrade.
#[cfg(unix)]
fn native(binary: &Path, tag: &str, active: bool) -> Option<bool> {
    let parent = binary.parent()?;
    let cellar = parent.parent()?.parent()?;
    if cellar.ends_with("Cellar/cxstatusline") && binary.ends_with("bin/cxstatusline") {
        let prefix = cellar.parent()?.parent()?;
        let entry = prefix.join("opt/cxstatusline/bin/cxstatusline");
        if entry.canonicalize().as_deref().ok() != Some(binary) {
            eprintln!(
                "Homebrew's active cxstatusline differs from this copy. Check brew info adrijshikhar/tap/cxstatusline."
            );
            return Some(false);
        }
        let brew = prefix.join("bin/brew");
        if process::executable("brew")
            .and_then(|file| file.canonicalize().ok())
            .is_none_or(|found| brew.canonicalize().ok() != Some(found))
        {
            eprintln!("Place this installation's Homebrew on PATH before updating.");
            return Some(false);
        }
        println!("Updating cxstatusline via Homebrew...");
        return Some(
            execute(
                &brew,
                &["upgrade", "adrijshikhar/tap/cxstatusline"],
                "Failed to update with Homebrew",
            ) && verify(&entry, tag, active),
        );
    }
    if crate::home()?
        .join(".local/bin/cxstatusline")
        .canonicalize()
        .as_deref()
        .ok()
        != Some(binary)
        || !parent.join(".cxstatusline.sha256").is_file()
    {
        return None;
    }
    println!("Updating cxstatusline from the verified release archive...");
    // Execute our bundled installer, never a newly downloaded shell script.
    let installer = include_str!("../../../../website/public/install.sh");
    Some(
        execute(
            Path::new("/bin/sh"),
            &["-c", installer, "install.sh", &format!("v{tag}")],
            "Failed to install standalone release",
        ) && verify(binary, tag, active),
    )
}

pub(super) fn run(flags: &[String]) -> i32 {
    if flags
        .iter()
        .any(|s| !matches!(s.as_str(), "--check" | "-h" | "--help"))
    {
        return super::usage();
    }
    if flags.iter().any(|s| matches!(s.as_str(), "-h" | "--help")) {
        println!(
            "usage: cxstatusline update [--check]\n\n  --check   check for a newer version without installing it"
        );
        return 0;
    }
    let current = env!("CXSTATUSLINE_VERSION");
    println!("Checking for cxstatusline updates...");
    let Some(curl) = process::executable("curl") else {
        eprintln!("Failed to check for updates: curl was not found on PATH.");
        return 1;
    };
    let Some(tag) = latest(&curl) else {
        eprintln!("Failed to check for updates: could not reach npm registry.");
        return 1;
    };
    let Ok(version) = Version::parse(&tag) else {
        eprintln!("Invalid version received from registry: {tag}");
        return 1;
    };
    if !version
        .cmp_precedence(&Version::parse(current).unwrap())
        .is_gt()
    {
        println!("cxstatusline is already up to date ({current}).");
        return 0;
    }
    if flags.iter().any(|s| s == "--check") {
        println!(
            "Update available: {current} -> {tag}\nRun `cxstatusline update` to upgrade the tool."
        );
        return 0;
    }
    let Ok(binary) = env::current_exe().and_then(fs::canonicalize) else {
        eprintln!("Could not locate this installation.");
        return 1;
    };
    let active = match crate::management::active() {
        Ok(active) => active,
        Err(e) => {
            eprintln!(
                "Could not check the active footer. {e}. Run cxstatusline doctor before updating."
            );
            return 1;
        }
    };
    #[cfg(unix)]
    if let Some(updated) = native(&binary, &tag, active) {
        if !updated {
            return 1;
        }
        println!("Successfully updated cxstatusline to {tag}.");
        return 0;
    }
    if let Some(dir) = project(&binary) {
        if checkout(dir) != 0 || !verify(&binary, &tag, active) {
            return 1;
        }
        println!("Successfully updated cxstatusline from git checkout.");
        return 0;
    }
    if !binary
        .ancestors()
        .nth(4)
        .is_some_and(|dir| dir.ends_with("node_modules/cxstatusline"))
    {
        eprintln!(
            "Unmanaged copy. Download and verify the standalone archive at https://github.com/adrijshikhar/cxstatusline/releases/tag/v{tag}, replace this executable, then run cxstatusline install if your footer was active."
        );
        return 1;
    }
    let path = binary.to_string_lossy();
    let (cmd, action) = if path.contains(".bun") {
        ("bun", "add")
    } else if path.contains("pnpm") {
        ("pnpm", "add")
    } else {
        ("npm", "install")
    };
    // pnpm installs a new package in a different versioned directory and
    // switches its global shim. Keep the shim path without canonicalizing it.
    let entry = if cmd == "pnpm" {
        let Some(entry) = crate::management::package_tool("cxstatusline") else {
            eprintln!(
                "Cannot locate the global pnpm launcher. Update manually with pnpm add -g cxstatusline@latest."
            );
            return 1;
        };
        if !verify(&entry, current, false) {
            return 1;
        }
        entry
    } else {
        binary
    };
    let args = [action, "-g", "cxstatusline@latest"];
    let invocation = format!("{cmd} {}", args.join(" "));
    println!("Updating cxstatusline via {cmd} ({invocation})...");
    if !install(cmd, &args, "Failed to update cxstatusline") {
        eprintln!("You can try updating manually with: {invocation}");
        return 1;
    }
    if !verify(&entry, &tag, active) {
        return 1;
    }
    println!("Successfully updated cxstatusline to {tag}.");
    0
}

#[test]
fn checkout_requires_project_identity_and_excludes_nested_packages() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    fs::create_dir_all(root.join("rust/provider")).unwrap();
    fs::write(root.join("rust/provider/Cargo.toml"), "").unwrap();
    fs::write(root.join(".git"), "").unwrap();
    fs::write(root.join("package.json"), r#"{"name":"unrelated"}"#).unwrap();
    let binary = root.join("bin/cxstatusline");
    assert!(project(&binary).is_none());
    fs::write(root.join("package.json"), r#"{"name":"cxstatusline"}"#).unwrap();
    assert_eq!(project(&binary), Some(root));
    assert!(project(&root.join("node_modules/work/bin")).is_none());
}
