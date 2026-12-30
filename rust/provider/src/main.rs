//! Standalone comparison with the Node provider for the prototype layouts.
#![forbid(unsafe_code)]

mod background;
mod git;
mod render;
mod settings;
mod text;

use serde_json::{Value, json, value::RawValue};
use std::collections::BTreeMap;
use std::io::{self, BufRead, Write};

const URI: &str = "ui://cxstatusline/footer";
const SERVER: &str = "cxstatusline";

fn error(id: &Value, code: i32, message: &str) -> Value {
    json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}})
}

fn answer(
    line: &str,
    settings: &mut settings::Settings,
    facts: &mut background::Background,
) -> Option<Value> {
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
            "serverInfo": {"name": SERVER, "version": env!("CARGO_PKG_VERSION")}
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
                "uri": URI, "mimeType": "application/json", "text": render::tree(snapshot, settings.read(), facts).to_string()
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

fn serve(mut input: impl BufRead, mut output: impl Write) -> io::Result<()> {
    let mut line = Vec::new();
    let mut settings = settings::Settings::new();
    let mut facts = background::Background::default();
    loop {
        line.clear();
        input.read_until(b'\n', &mut line)?;
        // EOF, including an unfinished last request.
        if line.last() != Some(&b'\n') {
            return Ok(());
        }
        if let Some(reply) = answer(&String::from_utf8_lossy(&line), &mut settings, &mut facts) {
            writeln!(output, "{reply}")?;
            output.flush()?;
        }
    }
}

fn main() {
    // Either end of the pipe may close first when Codex shuts down.
    let _ = serve(io::stdin().lock(), io::stdout().lock());
}

#[cfg(test)]
mod tests;
