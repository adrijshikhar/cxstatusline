//! The native footer JSON-RPC protocol.
#![forbid(unsafe_code)]

use crate::Footer;
use serde_json::{Value, json, value::RawValue};
use std::collections::BTreeMap;
use std::io::{self, BufRead, Write};

const URI: &str = "ui://cxstatusline/footer";
const SERVER: &str = "cxstatusline";

fn error(id: &Value, code: i32, message: &str) -> Value {
    json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}})
}

fn answer(line: &str, footer: &mut Footer) -> Option<Value> {
    if line.trim().is_empty() {
        return None;
    }
    // Keep request fields raw until needed. Even a deeply nested, invalid ID must
    // be ignored without descending into it on the process stack.
    let request = match serde_json::from_str::<BTreeMap<String, &RawValue>>(line) {
        Ok(request) => request,
        Err(_) if serde_json::from_str::<&RawValue>(line).is_ok() => return None,
        Err(_) => return Some(error(&Value::Null, -32700, "Parse error")),
    };
    let id: Value = serde_json::from_str(request.get("id")?.get()).ok()?;
    if !matches!(id, Value::String(_) | Value::Number(_) | Value::Null) {
        return None;
    }
    let method: String = serde_json::from_str(request.get("method")?.get()).ok()?;
    let result = match method.as_str() {
        "initialize" => json!({
            "protocolVersion": "2025-06-18",
            "capabilities": {"tools": {}, "resources": {}},
            "serverInfo": {"name": SERVER, "version": env!("CXSTATUSLINE_VERSION")}
        }),
        "tools/list" => json!({"tools": [{
            "name": "statusline",
            "title": SERVER,
            "description": "Shows the cxstatusline footer.",
            "inputSchema": {"type": "object", "properties": {}},
            "_meta": {
                "openai/ui": {"entrypoints": [{"type": "statusline", "resourceUri": URI}]},
                "ui": {"visibility": ["app"]}
            }
        }]}),
        "resources/read" => {
            let params: Value = request
                .get("params")
                .and_then(|p| serde_json::from_str(p.get()).ok())
                .unwrap_or_default();
            let snapshot = &params["_meta"]["com.openai/codex-statusline-state"];
            json!({"contents": [{
                "uri": URI, "mimeType": "application/json", "text": footer.render(snapshot)
            }]})
        }
        "resources/list" => json!({"resources": []}),
        "resources/templates/list" => json!({"resourceTemplates": []}),
        "tools/call" => {
            json!({"content": [{"type": "text", "text": "The footer is shown by Codex."}]})
        }
        "ping" => json!({}),
        _ => return Some(error(&id, -32601, &format!("Method not found: {method}"))),
    };
    Some(json!({"jsonrpc": "2.0", "id": id, "result": result}))
}

fn read_requests(mut input: impl BufRead, mut send: impl FnMut(Vec<u8>) -> bool) -> io::Result<()> {
    loop {
        let mut line = Vec::new();
        input.read_until(b'\n', &mut line)?;
        if line.last() != Some(&b'\n') || !send(line) {
            return Ok(());
        }
    }
}

/// Never let a blocked stdout prevent stdin EOF or signals from cancelling workers.
/// Keep at most 8 MiB of pending replies and allow a short flush on normal EOF.
pub fn run() -> i32 {
    use std::{
        sync::{
            Arc,
            atomic::{AtomicUsize, Ordering},
            mpsc,
        },
        thread,
        time::Duration,
    };
    let (events, requests) = mpsc::sync_channel(8);
    let interrupt = events.clone();
    if ctrlc::set_handler(move || {
        let _ = interrupt.send(None);
    })
    .is_err()
    {
        return 1;
    }
    let reader = events.clone();
    thread::spawn(move || {
        let _ = read_requests(io::stdin().lock(), |line| reader.send(Some(line)).is_ok());
        let _ = reader.send(None);
    });
    let (send, answers) = mpsc::channel::<Vec<u8>>();
    let (closed, done) = mpsc::channel();
    let pending = Arc::new(AtomicUsize::new(0));
    let bytes = pending.clone();
    thread::spawn(move || {
        let mut out = io::stdout().lock();
        for line in answers {
            if out.write_all(&line).and_then(|_| out.flush()).is_err() {
                let _ = events.send(None);
                break;
            }
            bytes.fetch_sub(line.len(), Ordering::Relaxed);
        }
        let _ = closed.send(());
    });
    let mut footer = Footer::default();
    while let Ok(Some(line)) = requests.recv() {
        if let Some(reply) = answer(&String::from_utf8_lossy(&line), &mut footer) {
            let mut data = reply.to_string().into_bytes();
            data.push(b'\n');
            if pending.fetch_add(data.len(), Ordering::Relaxed) + data.len() > 8 * 1024 * 1024
                || send.send(data).is_err()
            {
                break;
            }
        }
    }
    drop(requests);
    drop(send);
    drop(footer);
    let _ = done.recv_timeout(Duration::from_millis(200));
    0
}

#[cfg(test)]
mod tests;
