use std::{
    fs,
    io::Write,
    path::Path,
    process::{Command, Output, Stdio},
};

fn run(home: &Path, args: &[&str], input: &str) -> Output {
    run_with_env(home, args, input, &[])
}

fn run_with_env(home: &Path, args: &[&str], input: &str, vars: &[(&str, &str)]) -> Output {
    let mut child = Command::new(env!("CARGO_BIN_EXE_cxstatusline"))
        .env_clear()
        .envs(vars.iter().copied())
        .env("HOME", home)
        .env("PATH", home)
        .current_dir(home)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    if !input.is_empty() {
        child
            .stdin
            .take()
            .unwrap()
            .write_all(input.as_bytes())
            .unwrap();
    }
    child.wait_with_output().unwrap()
}

#[test]
fn render_ansi_and_failures() {
    let home = tempfile::tempdir().unwrap();
    let dir = home.path().join(".config/cxstatusline");
    fs::create_dir_all(&dir).unwrap();
    fs::write(
        dir.join("settings.json"),
        r#"{"version":3,"lines":[[{"type":"model","id":"0"}]]}"#,
    )
    .unwrap();
    let render = |input: &str| run(home.path(), &["render"], input);
    for (input, expected) in [
        (
            r#"{"payload_version":1,"model":{"name":"GPT"}}"#,
            "\x1b[0m\x1b[38;5;30mModel: GPT\x1b[39m\n",
        ),
        (
            r#"{"payload_version":1,"model":{"name":"\ud800"}}"#,
            "\x1b[0m\x1b[38;5;30mModel: �\x1b[39m\n",
        ),
        (r#"{"payload_version":1}"#, "codex\n"),
    ] {
        let out = render(input);
        assert_eq!(out.status.code(), Some(0));
        assert_eq!(out.stdout, expected.as_bytes());
        assert!(out.stderr.is_empty());
    }
    let version = format!(
        "{{\"payload_version\":{}42{}}}",
        "[".repeat(300),
        "]".repeat(300)
    );
    let error = render(&version);
    assert_eq!(error.status.code(), Some(2));
    assert!(error.stdout.is_empty());
    assert_eq!(
        error.stderr,
        b"cxstatusline: payload_version 42 is not supported; only 1 is\n"
    );
}

#[cfg(unix)]
#[test]
fn help_never_checks_or_updates_and_check_never_installs() {
    use std::os::unix::fs::PermissionsExt;
    let home = tempfile::tempdir().unwrap();
    let path = home.path();
    let log = path.join("called");
    for name in ["npm", "pnpm", "bun", "git", "cargo", "curl"] {
        let exe = path.join(name);
        fs::write(
            &exe,
            format!("#!/bin/sh\necho {name} >> called\necho '{{\"version\":\"99.0.0\"}}'\n"),
        )
        .unwrap();
        fs::set_permissions(exe, fs::Permissions::from_mode(0o700)).unwrap();
    }
    for flag in ["--help", "-h"] {
        let out = run(path, &["update", flag], "");
        assert!(out.status.success());
        assert!(out.stdout.starts_with(b"usage: cxstatusline update"));
        assert!(!log.exists());
    }
    let out = run(path, &["update", "--check"], "");
    assert!(out.status.success());
    assert_eq!(fs::read_to_string(log).unwrap(), "curl\n");
}

#[cfg(unix)]
#[test]
fn cached_command_receives_raw_fields_and_only_refreshes_matching_keys() {
    use std::{
        thread,
        time::{Duration, Instant},
    };
    let home = tempfile::tempdir().unwrap();
    let dir = home.path().join(".config/cxstatusline");
    fs::create_dir_all(&dir).unwrap();
    let file = dir.join("settings.json");
    fs::write(&file,r#"{"version":3,"lines":[[{"id":"0","type":"custom-command","commandPath":"/bin/cat","refreshMs":6e4}]]}"#).unwrap();
    let render = || {
        run(
            home.path(),
            &["render"],
            r#"{"payload_version":1,"unknown":{"field":"future"}}"#,
        )
    };
    let first = render();
    assert!(String::from_utf8_lossy(&first.stdout).contains("[Loading]"));
    let timeout = Instant::now() + Duration::from_secs(4);
    while !String::from_utf8_lossy(&render().stdout).contains("future") {
        assert!(Instant::now() < timeout);
        thread::sleep(Duration::from_millis(40));
    }
    let folder = home.path().join(".cache/cxstatusline/commands");
    let entry = fs::read_dir(&folder)
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    let name = entry.file_stem().unwrap().to_str().unwrap();
    let mut doc: serde_json::Value = serde_json::from_slice(&fs::read(&entry).unwrap()).unwrap();
    doc["input"] = "changed".into();
    fs::write(&entry, doc.to_string()).unwrap();
    let refresh = || run(home.path(), &["--internal-refresh-command", name], "");
    assert!(refresh().status.success());
    assert!(String::from_utf8_lossy(&render().stdout).contains("changed"));
    doc["command"] = "echo forged".into();
    fs::write(&entry, doc.to_string()).unwrap();
    assert_eq!(refresh().status.code(), Some(2));
    fs::write(file,r#"{"version":3,"lines":[[{"id":"0","type":"custom-command","commandPath":"/bin/sleep 20","timeout":50}]]}"#).unwrap();
    assert!(String::from_utf8_lossy(&render().stdout).contains("[Timeout]"));
}

#[cfg(unix)]
#[test]
fn update_verifies_the_requested_binary_after_running_the_installer() {
    use std::os::unix::fs::PermissionsExt;
    for manager in ["npm", "pnpm", "bun"] {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join(format!(".{manager}"));
        fs::create_dir(&root).unwrap();
        let path = "node_modules/cxstatusline/dist/bin/platform/cxstatusline";
        let exe = root.join(path);
        fs::create_dir_all(exe.parent().unwrap()).unwrap();
        fs::copy(env!("CARGO_BIN_EXE_cxstatusline"), &exe).unwrap();
        std::os::unix::fs::symlink(path, root.join("cxstatusline")).unwrap();
        let script = |name: &str, body: &str| {
            let path = root.join(name);
            fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
            fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
        };
        script("curl", r#"echo '{"version":"99.0.0"}'"#);
        let update = || {
            Command::new(&exe)
                .current_dir(&root)
                .env_clear()
                .env("HOME", &root)
                .env("PATH", &root)
                .arg("update")
                .output()
                .unwrap()
        };
        script(manager, "exit 1");
        assert!(!update().status.success());
        script(manager, "exit 0");
        let stale = update();
        assert!(!stale.status.success());
        assert!(String::from_utf8_lossy(&stale.stderr).contains("Could not verify"));
        let dest = if manager == "pnpm" {
            "cxstatusline"
        } else {
            path
        };
        script(manager, &format!(r#"echo "$@" > args; /bin/mv new {dest}"#));
        script("new", "echo cxstatusline 99.0.0");
        let result = update();
        assert!(result.status.success(), "{result:?}");
        let verb = if manager == "npm" { "install" } else { "add" };
        assert_eq!(
            fs::read_to_string(root.join("args")).unwrap(),
            format!("{verb} -g cxstatusline@latest\n")
        );
    }
}

#[cfg(target_os = "macos")]
#[test]
fn render_reads_active_and_wired_pages() {
    use std::os::unix::fs::PermissionsExt;
    let home = tempfile::tempdir().unwrap();
    let vm = home.path().join("vm_stat");
    fs::write(&vm,"#!/bin/sh\necho 'page size of 16384 bytes\nPages active: 131072.\nPages wired down: 131072.'\n").unwrap();
    fs::set_permissions(&vm, fs::Permissions::from_mode(0o700)).unwrap();
    let dir = home.path().join(".config/cxstatusline");
    fs::create_dir_all(&dir).unwrap();
    fs::write(
        dir.join("settings.json"),
        r#"{"version":3,"lines":[[{"id":"0","type":"free-memory"}]]}"#,
    )
    .unwrap();
    let out = run(home.path(), &["render"], r#"{"payload_version":1}"#);
    assert!(String::from_utf8_lossy(&out.stdout).contains("4.0G"));
}

#[test]
fn import_drops_dormant_commands_and_still_requires_explicit_consent() {
    let home = tempfile::tempdir().unwrap();
    let source = r#"{"lines":[[{"type":"model","commandPath":"echo inert","timeout":120,"refreshMs":5000}]]}"#;
    let import = |data| run(home.path(), &["import", "-", "-y"], data);
    let result = import(source);
    assert!(result.status.success(), "{:?}", result.stderr);
    let saved = home.path().join(".config/cxstatusline/settings.json");
    let before = fs::read(&saved).unwrap();
    let settings: serde_json::Value = serde_json::from_slice(&before).unwrap();
    assert_eq!(
        settings["lines"][0][0],
        serde_json::json!({"type":"model","id":"import-0-0"})
    );
    let result = import(&source.replace("model", "custom-command"));
    assert!(!result.status.success());
    assert!(String::from_utf8_lossy(&result.stderr).contains("requires confirmation"));
    assert_eq!(before, fs::read(saved).unwrap());
}

#[test]
fn render_emits_only_generated_directory_links_and_closes_them_after_clipping() {
    use serde_json::json;
    let home = tempfile::tempdir().unwrap();
    let config = home.path().join(".config/cxstatusline");
    fs::create_dir_all(&config).unwrap();
    let render = |root: &str, cwd: &str, mode: &str, width: &str| {
        let settings = json!({"version":3,"colorLevel":0,"lines":[[
            {"type":"git-root-dir","id":"g","metadata":{"linkToIDE":mode}},
            {"type":"current-working-dir","id":"c","metadata":{"linkTo":"file"}}
        ]]});
        fs::write(config.join("settings.json"), settings.to_string()).unwrap();
        let input = json!({"payload_version":1,"session":{"project_root":root,"cwd":cwd}});
        let result = run_with_env(
            home.path(),
            &["render"],
            &input.to_string(),
            &[("CXSTATUSLINE_WIDTH", width)],
        );
        assert!(result.status.success());
        String::from_utf8(result.stdout).unwrap()
    };
    let close = "\x1b]8;;\x1b\\";
    for mode in ["vscode", "cursor", "zed"] {
        let row = render("/a b/c#d", "/tmp/?", mode, "120");
        assert!(
            row.contains(&format!(
                "\x1b]8;;{mode}://file/a%20b/c%23d\x1b\\c#d{close}"
            )),
            "{row:?}"
        );
        assert!(row.contains("\x1b]8;;file:///tmp/%3F\x1b\\"), "{row:?}");
        assert_eq!(row.matches(close).count(), 2);
    }
    let clipped = render("/repository", "/tmp", "zed", "12");
    assert_eq!(
        clipped,
        format!("\x1b]8;;zed://file/repository\x1b\\rep...{close}\n")
    );
    for mode in ["javascript", "file", "cursor\x1b]52;c;bad\x07"] {
        let row = render(
            "/folder",
            "relative\x02\x1b]8;;bad\x07text\x1b]8;;\x07\x03",
            mode,
            "120",
        );
        assert!(!row.contains(['\x1b', '\x02', '\x03']), "{row:?}");
        assert!(!row.contains("bad"));
    }
    // Empty root text cannot donate its URL to a later visible directory.
    let row = render("/", "/tmp", "cursor", "120");
    assert!(!row.contains("cursor:"));
    assert!(row.contains("file:///tmp"));
}
