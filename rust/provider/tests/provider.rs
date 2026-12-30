#![cfg(unix)]
use rustix::process::{Pid, Signal, kill_process, test_kill_process};
use serde_json::json;
use std::{
    fs,
    io::Write,
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};

fn wait_for(mut ready: impl FnMut() -> bool) {
    let limit = Instant::now() + Duration::from_secs(3);
    while !ready() {
        assert!(Instant::now() < limit, "provider did not settle");
        thread::sleep(Duration::from_millis(10));
    }
}

fn start(home: &std::path::Path) -> Child {
    Command::new(env!("CARGO_BIN_EXE_cxstatusline-provider"))
        .arg("provider")
        .env_clear()
        .env("HOME", home)
        .env("PATH", "/usr/bin:/bin")
        .current_dir(home)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap()
}

fn shutdown(mut child: Child, signal: Option<Signal>) {
    if let Some(sig) = signal {
        kill_process(Pid::from_child(&child), sig).unwrap();
    } else {
        drop(child.stdin.take());
    }
    wait_for(|| child.try_wait().unwrap().is_some());
    assert!(child.wait().unwrap().success());
}

#[test]
fn blocked_output_never_prevents_shutdown() {
    let home = tempfile::tempdir().unwrap();
    for signal in [None, Some(Signal::TERM)] {
        let mut child = start(home.path());
        child
            .stdin
            .as_mut()
            .unwrap()
            .write_all(
                b"{\"id\":1,\"method\":\"tools/list\"}\n"
                    .repeat(5000)
                    .as_slice(),
            )
            .unwrap();
        shutdown(child, signal);
    }
}

#[test]
fn shutdown_cancels_shell_and_descendant() {
    for signal in [
        None,
        Some(Signal::TERM),
        Some(Signal::INT),
        Some(Signal::HUP),
    ] {
        let home = tempfile::tempdir().unwrap();
        let config = home.path().join(".config/cxstatusline");
        fs::create_dir_all(&config).unwrap();
        let settings = json!({"version":3,"flexMode":"full","lines":[[{"id":"0","type":"custom-command","commandPath":"sleep 30 & echo $$ $! > tmp; mv tmp pids; wait"}]]});
        fs::write(config.join("settings.json"), settings.to_string()).unwrap();
        let mut child = start(home.path());
        let request = json!({"id":1,"method":"resources/read","params":{"_meta":{"com.openai/codex-statusline-state":{"thread":{"id":"a","workspace":{"cwd":home.path()}}}}}});
        writeln!(child.stdin.as_mut().unwrap(), "{request}").unwrap();
        let file = home.path().join("pids");
        wait_for(|| file.exists());
        let pids: Vec<_> = fs::read_to_string(file)
            .unwrap()
            .split_whitespace()
            .map(|s| Pid::from_raw(s.parse().unwrap()).unwrap())
            .collect();
        assert_eq!(pids.len(), 2);
        assert!(pids.iter().all(|&pid| test_kill_process(pid).is_ok()));
        shutdown(child, signal);
        wait_for(|| pids.iter().all(|&pid| test_kill_process(pid).is_err()));
    }
}

#[test]
fn custom_results_are_cached_within_one_thread_only() {
    use std::io::{BufRead, BufReader};
    let home = tempfile::tempdir().unwrap();
    let config = home.path().join(".config/cxstatusline");
    fs::create_dir_all(&config).unwrap();
    let settings = json!({"version":3,"flexMode":"full","lines":[[{"id":"0","type":"custom-command","commandPath":"echo invoked >> invocations; cat"}]]});
    fs::write(config.join("settings.json"), settings.to_string()).unwrap();
    let mut child = start(home.path());
    let mut stdout = BufReader::new(child.stdout.take().unwrap());
    let mut read = |id: &str| {
        let request = json!({"id":1,"method":"resources/read","params":{"_meta":{"com.openai/codex-statusline-state":{"thread":{"id":id,"workspace":{"cwd":home.path()}}}}}});
        writeln!(child.stdin.as_mut().unwrap(), "{request}").unwrap();
        let mut reply = String::new();
        stdout.read_line(&mut reply).unwrap();
        reply
    };
    for id in ["first-thread", "second-thread"] {
        let reply = read(id);
        assert!(!reply.contains("first-thread"));
        wait_for(|| read(id).contains(id));
    }
    assert!(read("first-thread").contains("first-thread"));
    assert_eq!(
        fs::read_to_string(home.path().join("invocations"))
            .unwrap()
            .lines()
            .count(),
        2
    );
    shutdown(child, None);
}
