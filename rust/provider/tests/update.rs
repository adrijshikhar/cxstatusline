//! Offline package-manager update. No real registry, Codex or package manager.
use std::{fs, path::Path, process::Command};

#[cfg(unix)]
fn script(root: &Path, name: &str, source: &str) {
    use std::os::unix::fs::PermissionsExt;
    let file = root.join(name);
    fs::write(&file, format!("#!/bin/sh\n{source}\n")).unwrap();
    fs::set_permissions(file, fs::Permissions::from_mode(0o700)).unwrap();
}

#[cfg(unix)]
fn tools(root: &Path, manager: &str) {
    script(root, "curl", r#"echo '{"version":"99.0.0"}'"#);
    script(root, manager, "echo \"$@\" > installed");
    script(
        root,
        "cxstatusline",
        &format!(
            "if [ -f installed ]; then echo cxstatusline 99.0.0; else echo cxstatusline {}; fi",
            env!("CXSTATUSLINE_VERSION")
        ),
    );
}

#[cfg(windows)]
fn tools(root: &Path, manager: &str) {
    // curl.exe is looked up by its full name, so a .cmd cannot stand in for
    // this program. Keep the installer and launcher as actual npm-style shims.
    let source = root.join("curl.rs");
    fs::write(
        &source,
        r#"fn main(){println!("{{\"version\":\"99.0.0\"}}");}"#,
    )
    .unwrap();
    assert!(
        Command::new("rustc")
            .arg(source)
            .arg("-o")
            .arg(root.join("curl.exe"))
            .status()
            .unwrap()
            .success()
    );
    fs::write(
        root.join(format!("{manager}.cmd")),
        "@echo off\r\necho %* > installed\r\n",
    )
    .unwrap();
    fs::write(root.join("cxstatusline.cmd"),format!("@echo off\r\nif exist installed (echo cxstatusline 99.0.0) else (echo cxstatusline {})\r\n",env!("CXSTATUSLINE_VERSION"))).unwrap();
}

#[test]
fn update_via_a_stable_pnpm_launcher_preserves_the_old_executable() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("pnpm global");
    fs::create_dir(&root).unwrap();
    tools(&root, "pnpm");
    let old = root
        .join("node_modules/cxstatusline/dist/bin/platform")
        .join(if cfg!(windows) {
            "cxstatusline.exe"
        } else {
            "cxstatusline"
        });
    fs::create_dir_all(old.parent().unwrap()).unwrap();
    fs::copy(env!("CARGO_BIN_EXE_cxstatusline"), &old).unwrap();
    let run = || {
        let mut cmd = Command::new(&old);
        cmd.env_clear()
            .env("HOME", &root)
            .env(
                "PATH",
                std::env::join_paths([Path::new("."), root.as_path()]).unwrap(),
            )
            .current_dir(&root);
        #[cfg(windows)]
        for key in ["SystemRoot", "ComSpec", "PATHEXT"] {
            cmd.env(key, std::env::var_os(key).unwrap());
        }
        cmd.arg("update").output().unwrap()
    };
    // A possibly active registration must be inspected before the install.
    let config = root.join(".codex/config.toml");
    fs::create_dir(config.parent().unwrap()).unwrap();
    fs::write(&config, "[mcp_servers.cxstatusline]").unwrap();
    let blocked = run();
    assert!(!blocked.status.success());
    assert!(String::from_utf8_lossy(&blocked.stderr).contains("active footer"));
    assert!(!root.join("installed").exists());
    fs::remove_file(config).unwrap();
    let updated = run();
    assert!(updated.status.success(), "{updated:?}");
    assert_eq!(
        fs::read_to_string(root.join("installed")).unwrap().trim(),
        "add -g cxstatusline@latest"
    );
    assert!(old.is_file());
}
