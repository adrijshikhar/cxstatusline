//! One private app-server process per view of Codex configuration.
//! Neither its output nor its error payload is suitable for diagnostics.
use super::{Result, STOP, TIMEOUT, VERSION};
use process_wrap::std::*;
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Read, Write},
    path::Path,
    process::{Command, Stdio},
    sync::{atomic::Ordering, mpsc},
    thread,
    time::{Duration, Instant},
};

pub(super) struct Client {
    child: Box<dyn ChildWrapper>,
    input: Option<mpsc::Sender<Value>>,
    answers: mpsc::Receiver<Value>,
    next: u64,
    verifying: bool,
}

impl Client {
    pub(super) fn open(bin: &Path) -> Result<Self> {
        Self::start(bin, false)
    }

    // After a write the read-only revision check must finish even on Ctrl-C.
    pub(super) fn verification(bin: &Path) -> Result<Self> {
        Self::start(bin, true)
    }

    fn start(bin: &Path, verifying: bool) -> Result<Self> {
        let mut cmd = Command::new(bin);
        cmd.arg("app-server")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        let mut wrapped = CommandWrap::from(cmd);
        #[cfg(unix)]
        wrapped.wrap(ProcessGroup::leader());
        #[cfg(windows)]
        wrapped.wrap(JobObject);
        let mut child = wrapped.spawn()?;
        let mut writer = child.stdin().take().ok_or("Codex stdin unavailable")?;
        let mut reader = BufReader::new(child.stdout().take().ok_or("Codex stdout unavailable")?);
        let (input, requests) = mpsc::channel();
        let (output, answers) = mpsc::sync_channel(2);
        let mut client = Self {
            child,
            input: Some(input),
            answers,
            next: 0,
            verifying,
        };
        thread::Builder::new().spawn(move || {
            for message in requests {
                if writeln!(writer, "{message}").is_err() {
                    break;
                }
            }
        })?;
        thread::Builder::new().spawn(move || {
            let mut line = String::new();
            loop {
                line.clear();
                if reader
                    .by_ref()
                    .take(8 * 1024 * 1024)
                    .read_line(&mut line)
                    .is_err()
                    || !line.ends_with('\n')
                {
                    break;
                }
                let Ok(message) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                if message.get("method").is_none()
                    && message["id"].is_u64()
                    && output.send(message).is_err()
                {
                    break;
                }
            }
        })?;
        client.request("initialize",json!({"clientInfo":{"name":"cxstatusline","version":VERSION},"capabilities":{"experimentalApi":true}}))?;
        client.send(json!({"method":"initialized"}))?;
        Ok(client)
    }

    fn send(&self, message: Value) -> Result<()> {
        self.input
            .as_ref()
            .ok_or("closed app-server")?
            .send(message)
            .map_err(|_| "Codex app-server closed its input".into())
    }

    pub(super) fn request(&mut self, method: &str, params: Value) -> Result<Value> {
        self.next += 1;
        let deadline = Instant::now() + TIMEOUT;
        let cancellable = !self.verifying || !matches!(method, "initialize" | "config/read");
        if cancellable && STOP.load(Ordering::Relaxed) {
            return Err("interrupted".into());
        }
        self.send(json!({"id":self.next,"method":method,"params":params}))?;
        loop {
            // Drain an in-flight write acknowledgement even on an interrupt.
            // Without it we cannot know whether the file is ours to roll back.
            if cancellable && method != "config/batchWrite" && STOP.load(Ordering::Relaxed) {
                return Err("interrupted".into());
            }
            if Instant::now() >= deadline {
                return Err(format!("Codex app-server timed out during {method}").into());
            }
            match self.answers.recv_timeout(Duration::from_millis(50)) {
                Ok(mut answer) if answer["id"] == self.next => {
                    if !answer["error"].is_null() || answer.get("result").is_none() {
                        return Err(format!("Codex refused {method}").into());
                    }
                    return Ok(answer["result"].take());
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    return Err(format!("Codex exited during {method}").into());
                }
                _ => {}
            }
        }
    }
}

impl Drop for Client {
    fn drop(&mut self) {
        self.input.take();
        let deadline = Instant::now() + Duration::from_secs(1);
        while Instant::now() < deadline {
            match self.child.try_wait() {
                Ok(Some(_)) => return,
                Ok(None) => thread::sleep(Duration::from_millis(5)),
                Err(_) => break,
            }
        }
        let _ = self.child.start_kill();
        let _ = self.child.wait();
    }
}
