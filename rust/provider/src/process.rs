//! One killable process tree per background task. No pipe can block the refresh deadline.
use process_wrap::std::*;
use std::{
    env,
    io::{Read, Write},
    path::PathBuf,
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};

pub struct Answer {
    pub status: Option<i32>,
    pub signal: Option<String>,
    pub stdout: String,
    pub stderr: String,
}

pub fn executable(name: &str) -> Option<PathBuf> {
    env::split_paths(&env::var_os("PATH")?)
        .filter(|p| p.is_absolute())
        .map(|p| {
            if cfg!(windows) {
                p.join(format!("{name}.exe"))
            } else {
                p.join(name)
            }
        })
        .find(|file| {
            let Ok(meta) = file.metadata() else {
                return false;
            };
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                if meta.permissions().mode() & 0o111 == 0 {
                    return false;
                }
            }
            meta.is_file()
        })
}

fn drain(
    mut pipe: impl Read + Send + 'static,
    limit: u64,
    stderr: bool,
    strict: bool,
) -> Option<thread::JoinHandle<Result<String, &'static str>>> {
    thread::Builder::new()
        .spawn(move || {
            let mut bytes = Vec::new();
            pipe.by_ref()
                .take(limit + 1)
                .read_to_end(&mut bytes)
                .map_err(|_| "EIO")?;
            if stderr {
                bytes.truncate(limit as usize);
                std::io::copy(&mut pipe, &mut std::io::sink()).map_err(|_| "EIO")?;
            } else if bytes.len() as u64 > limit {
                return Err("ENOBUFS");
            }
            if strict {
                String::from_utf8(bytes).map_err(|_| "EILSEQ")
            } else {
                Ok(String::from_utf8_lossy(&bytes).into_owned())
            }
        })
        .ok()
}

pub fn run(
    cmd: Command,
    input: Option<String>,
    stop: &AtomicBool,
    deadline: Instant,
) -> Option<Answer> {
    execute(cmd, input, stop, deadline).ok()
}

pub fn execute(
    mut cmd: Command,
    input: Option<String>,
    stop: &AtomicBool,
    deadline: Instant,
) -> Result<Answer, &'static str> {
    let check = || {
        if stop.load(Ordering::Relaxed) {
            Err("ECANCELED")
        } else if Instant::now() >= deadline {
            Err("ETIMEDOUT")
        } else {
            Ok(())
        }
    };
    check()?;
    let strict = cmd.get_args().any(|arg| arg == "--show-scope");
    let limit = if cmd.get_program().as_encoded_bytes().ends_with(b"/ps") {
        4 * 1024 * 1024
    } else {
        65536
    };
    cmd.stdin(if input.is_some() {
        Stdio::piped()
    } else {
        Stdio::null()
    })
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
    let mut command = CommandWrap::from(cmd);
    #[cfg(unix)]
    command.wrap(ProcessGroup::leader());
    #[cfg(windows)]
    command.wrap(JobObject);
    let mut child = command.spawn().map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => "ENOENT",
        std::io::ErrorKind::PermissionDenied => "EACCES",
        _ => "EIO",
    })?;
    let result = (|| {
        let stdout =
            drain(child.stdout().take().ok_or("EIO")?, limit, false, strict).ok_or("EIO")?;
        let stderr = drain(child.stderr().take().ok_or("EIO")?, 65536, true, false).ok_or("EIO")?;
        if let Some(data) = input {
            let mut pipe = child.stdin().take().ok_or("EIO")?;
            thread::Builder::new()
                .spawn(move || {
                    let _ = pipe.write_all(data.as_bytes());
                })
                .map_err(|_| "EIO")?;
        }
        let collect = |job: thread::JoinHandle<Result<String, &'static str>>| {
            while !job.is_finished() {
                check()?;
                thread::sleep(Duration::from_millis(2));
            }
            job.join().map_err(|_| "EIO")?
        };
        let stdout = collect(stdout)?;
        let stderr = collect(stderr)?;
        loop {
            check()?;
            if let Some(status) = child.try_wait().map_err(|_| "EIO")? {
                #[cfg(unix)]
                let signal =
                    std::os::unix::process::ExitStatusExt::signal(&status).map(|n| match n {
                        1 => "SIGHUP".into(),
                        2 => "SIGINT".into(),
                        9 => "SIGKILL".into(),
                        13 => "SIGPIPE".into(),
                        15 => "SIGTERM".into(),
                        _ => n.to_string(),
                    });
                #[cfg(not(unix))]
                let signal = None;
                return Ok(Answer {
                    status: status.code(),
                    signal,
                    stdout,
                    stderr,
                });
            }
            thread::sleep(Duration::from_millis(2));
        }
    })();
    if result.is_err() {
        let _ = child.start_kill();
        let _ = child.wait();
    }
    result
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    fn run_script(script: &str, timeout: Duration) -> Result<Answer, &'static str> {
        let mut cmd = Command::new("/bin/sh");
        cmd.env_clear()
            .env("PATH", "/usr/bin:/bin")
            .args(["-c", script]);
        execute(
            cmd,
            Some("x".repeat(200_000)),
            &AtomicBool::new(false),
            Instant::now() + timeout,
        )
    }

    #[test]
    fn independent_pipes_and_deadlines() {
        let timeout = Duration::from_secs(3);
        let answer = run_script("head -c 500000 /dev/zero >&2; printf '\\377ok'", timeout).unwrap();
        assert_eq!(answer.status, Some(0));
        assert_eq!(answer.stdout, "�ok");
        assert_eq!(answer.stderr.len(), 65536);
        assert_eq!(
            run_script("head -c 65537 /dev/zero; sleep 20", timeout).err(),
            Some("ENOBUFS")
        );
        assert_eq!(
            run_script("sleep 20", Duration::from_millis(100)).err(),
            Some("ETIMEDOUT")
        );
    }
}
