//! Exercise the installed CLI against a disposable working directory. No user Git,
//! Codex, or cxstatusline configuration is inherited.
use serde_json::json;
use std::{
    fs,
    io::Write,
    path::Path,
    process::{Command, Stdio},
};

fn isolated(bin: &str, home: &Path) -> Command {
    let mut cmd = Command::new(bin);
    cmd.env_clear()
        .current_dir(home)
        .env("HOME", home)
        .env("USERPROFILE", home)
        .env("GIT_CONFIG_NOSYSTEM", "1");
    for key in ["PATH", "SystemRoot", "ComSpec", "TEMP", "TMP", "TMPDIR"] {
        if let Some(value) = std::env::var_os(key) {
            cmd.env(key, value);
        }
    }
    cmd
}

fn cli(home: &Path, mode: &str, xdg: &str, request: &str) -> String {
    let mut child = isolated(env!("CARGO_BIN_EXE_cxstatusline"), home)
        .arg(mode)
        .env("XDG_CONFIG_HOME", xdg)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    writeln!(child.stdin.take().unwrap(), "{request}").unwrap();
    let answer = child.wait_with_output().unwrap();
    assert!(answer.status.success());
    String::from_utf8(answer.stdout).unwrap()
}

fn layout(root: &Path, widget: serde_json::Value) {
    let dir = root.join("cxstatusline");
    fs::create_dir_all(&dir).unwrap();
    let settings = json!({"version":3,"colorLevel":0,"lines":[[widget]]});
    fs::write(dir.join("settings.json"), settings.to_string()).unwrap();
}

#[test]
fn relative_config_is_never_loaded_from_the_working_directory() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    layout(
        &root.join(".config"),
        json!({"id":"0","type":"custom-text","customText":"HOME_LAYOUT"}),
    );
    layout(
        root,
        json!({"id":"0","type":"custom-text","customText":"WORKSPACE_LAYOUT"}),
    );
    for xdg in ["", "."] {
        for (mode, input) in [
            ("render", r#"{"payload_version":1}"#),
            (
                "provider",
                r#"{"id":1,"method":"resources/read","params":{"_meta":{"com.openai/codex-statusline-state":{"thread":{"id":"a"}}}}}"#,
            ),
        ] {
            let output = cli(root, mode, xdg, input);
            assert!(output.contains("HOME_LAYOUT"), "{mode}: {output}");
            assert!(!output.contains("WORKSPACE_LAYOUT"));
        }
    }
}

#[test]
fn real_git_diff_counts_changes_without_running_repository_filters() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let git = |args: &[&str]| {
        let answer = isolated("git", root).args(args).output().unwrap();
        assert!(answer.status.success(), "{answer:?}");
    };
    git(&["init", "-q"]);
    git(&["config", "core.autocrlf", "false"]);
    fs::write(root.join("sample"), "old\n").unwrap();
    git(&["add", "sample"]);
    git(&[
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "commit",
        "-qm",
        "initial",
    ]);
    fs::write(root.join(".gitattributes"), "sample filter=local.driver\n").unwrap();
    git(&[
        "config",
        "filter.local.driver.clean",
        "echo ran > marker; cat",
    ]);
    fs::write(root.join("sample"), "new\nsecond\n").unwrap();
    // Control: the planted filter really runs on a plain working-tree diff.
    git(&["diff", "--shortstat"]);
    let marker = root.join("marker");
    assert!(marker.is_file());
    fs::remove_file(&marker).unwrap();

    let cfg = root.join(".config");
    layout(&cfg, json!({"id":"0","type":"git-changes"}));
    let input = json!({"payload_version":1,"session":{"cwd":root}});
    let output = cli(root, "render", cfg.to_str().unwrap(), &input.to_string());
    assert!(!marker.exists());
    assert_eq!(output.trim(), "(+2,-1)");
}
