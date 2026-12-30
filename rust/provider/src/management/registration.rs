//! Read the user's layer separately from the effective configuration. Preserve
//! unowned server options, including named environment-variable forwarding.
use super::{
    Result,
    client::Client,
    files::{Paths, read, resolve},
};
use serde_json::{Value, json};
use std::{collections::HashSet, path::Path};

pub(super) const SERVER: &str = "mcp_servers.cxstatusline";
pub(super) const SELECTION: &str = "tui.status_line_provider";
const COPIED: [&str; 3] = ["XDG_CONFIG_HOME", "XDG_CACHE_HOME", "CODEX_HOME"];
const FORWARD: [&str; 4] = ["GH_TOKEN", "GITHUB_TOKEN", "GH_CONFIG_DIR", "COLORTERM"];

pub(super) fn ours() -> Value {
    json!({"server":"cxstatusline","tool":"statusline"})
}

pub(super) fn selection(value: &Value) -> &Value {
    &value["tui"]["status_line_provider"]
}
pub(super) fn server(value: &Value) -> &Value {
    &value["mcp_servers"]["cxstatusline"]
}

// Avoid starting Codex at all for an unrelated config (including project names
// and comments). A malformed file is not proof that the registration is gone.
pub(super) fn present(paths: &Paths) -> Result<bool> {
    let Some(bytes) = read(&paths.config)? else {
        return Ok(false);
    };
    let doc = std::str::from_utf8(&bytes)?
        .parse::<toml_edit::DocumentMut>()
        .map_err(|_| "cannot determine the registration in malformed config.toml")?;
    Ok(doc
        .get("mcp_servers")
        .and_then(|s| s.get("cxstatusline"))
        .is_some()
        || doc
            .get("tui")
            .and_then(|t| t.get("status_line_provider"))
            .and_then(|s| s.get("server"))
            .and_then(toml_edit::Item::as_str)
            == Some("cxstatusline"))
}

// The provider receives its registered XDG paths, not the maintenance shell's.
pub(super) fn use_provider_paths(paths: &mut Paths, config: &Value) {
    let server = server(config);
    if !server.is_object() {
        return;
    }
    let absolute = |key: &str| {
        server["env"][key]
            .as_str()
            .map(Path::new)
            .filter(|p| p.is_absolute())
    };
    let home = absolute("HOME").unwrap_or(&paths.home);
    let root = |key, default| {
        absolute(key)
            .map(Path::to_owned)
            .unwrap_or_else(|| home.join(default))
    };
    paths.settings = root("XDG_CONFIG_HOME", ".config").join("cxstatusline/settings.json");
    paths.cache = root("XDG_CACHE_HOME", ".cache").join("cxstatusline/commands");
}

pub(super) struct Config {
    pub user: Value,
    pub effective: Value,
    pub version: Option<String>,
}

pub(super) fn config(client: &mut Client, paths: &Paths) -> Result<Config> {
    let response = client.request("config/read", json!({"includeLayers":true}))?;
    let layer = response["layers"]
        .as_array()
        .and_then(|layers| layers.iter().find(|entry| entry["name"]["type"] == "user"))
        .ok_or("missing user layer in Codex config")?;
    let file = layer["name"]["file"]
        .as_str()
        .ok_or("missing user config path")?;
    if resolve(Path::new(file))? != resolve(&paths.config)? {
        return Err("Codex reported a different configuration path".into());
    }
    if !layer["config"].is_object() || !response["config"].is_object() {
        return Err("invalid Codex configuration response".into());
    }
    Ok(Config {
        user: layer["config"].clone(),
        effective: response["config"].clone(),
        version: layer["version"].as_str().map(str::to_owned),
    })
}

pub(super) fn entry(existing: &Value, path: &Path, update: bool) -> Result<Value> {
    let mut server = if existing.is_object() {
        existing.clone()
    } else {
        json!({})
    };
    let object = server.as_object_mut().unwrap();
    if object.get("enabled") == Some(&Value::Bool(false)) {
        object.remove("enabled");
    }
    if !update {
        let mut settings = existing["env"].as_object().cloned().unwrap_or_default();
        settings.retain(|k, _| !k.starts_with("CXSTATUSLINE_") && !COPIED.contains(&k.as_str()));
        for name in COPIED {
            if let Some(value) = crate::absolute_env(name) {
                settings.insert(
                    name.into(),
                    json!(value.to_str().ok_or("configuration path is not UTF-8")?),
                );
            }
        }
        server["env"] = Value::Object(settings);
    }
    let mut vars = existing["env_vars"].as_array().cloned().unwrap_or_default();
    for name in FORWARD {
        if !vars.iter().any(|v| v == name || v["name"] == name) {
            vars.push(json!(name));
        }
    }
    server["command"] = json!(path.to_str().ok_or("provider path is not UTF-8")?);
    server["args"] = json!(["provider"]);
    server["env_vars"] = Value::Array(vars);
    Ok(server)
}

pub(super) fn feature(client: &mut Client) -> Result<()> {
    let mut seen = HashSet::new();
    let mut params = json!({});
    loop {
        let page = client.request("experimentalFeature/list", params)?;
        if let Some(flag) = page["data"].as_array().and_then(|list| {
            list.iter()
                .find(|f| f["name"] == "tui_extensions_statusline")
        }) {
            if flag["enabled"] != true {
                return Err("custom status lines are disabled in Codex".into());
            }
            break;
        }
        let next = page["nextCursor"]
            .as_str()
            .ok_or("Codex does not support custom status lines")?;
        if !seen.insert(next.to_owned()) || seen.len() > 100 {
            return Err("invalid Codex feature pagination".into());
        }
        params = json!({"cursor":next});
    }
    Ok(())
}

pub(super) fn confirm(client: &mut Client, effective: &Value, path: &Path) -> Result<()> {
    feature(client)?;
    if *selection(effective) != ours() {
        return Err(
            "a managed setting or another edit prevents the footer from being selected".into(),
        );
    }
    let actual = server(effective);
    if actual["command"].as_str() != path.to_str()
        || actual["args"] != json!(["provider"])
        || actual["enabled"] == false
    {
        return Err("Codex did not select the staged native provider".into());
    }
    tool(client)
}

pub(super) fn tool(client: &mut Client) -> Result<()> {
    let status = client.request(
        "mcpServerStatus/list",
        json!({"serverName":"cxstatusline","detail":"toolsAndAuthOnly"}),
    )?;
    let server = status["data"]
        .as_array()
        .and_then(|s| s.iter().find(|v| v["name"] == "cxstatusline"))
        .ok_or("Codex did not list the cxstatusline server")?;
    if !server["toolsError"].is_null() {
        return Err("Codex could not read the footer tools".into());
    }
    let points = &server["tools"]["statusline"]["_meta"]["openai/ui"]["entrypoints"];
    if !points.as_array().is_some_and(|list| {
        list.iter().any(|entry| {
            entry["type"] == "statusline" && entry["resourceUri"] == "ui://cxstatusline/footer"
        })
    }) {
        return Err("Codex did not see the footer tool".into());
    }
    Ok(())
}
