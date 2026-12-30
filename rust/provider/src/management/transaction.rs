//! Let Codex do the writing. Reopen it before accepting the result; a writer
//! may have cached the view of the file that preceded its own edit.
use super::{
    Result, STOP,
    client::Client,
    files::{self, Original, Paths},
    registration::*,
};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::atomic::Ordering,
};

// Codex versions describe parsed values and omit comments. Treat every line
// containing '#' conservatively, including inline comments and quoted hashes.
fn comments(bytes: &Option<Vec<u8>>) -> impl Iterator<Item = &[u8]> {
    bytes
        .as_deref()
        .unwrap_or_default()
        .split(|&b| b == b'\n')
        .filter(|line| line.contains(&b'#'))
}

fn valid_selection(value: &Value) -> bool {
    value.is_null()
        || value == "default"
        || value["server"].is_string() && value["tool"].is_string()
}

fn previous(paths: &Paths) -> Result<(PathBuf, Option<Value>)> {
    let current = paths.state_file()?;
    let path = if current.try_exists()? {
        current
    } else {
        paths.state.join("native.json")
    };
    let value = files::read(&path)?
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .filter(|v| v["version"] == 1 && v.get("previous").is_some_and(valid_selection))
        .map(|v| v["previous"].clone());
    Ok((path, value))
}

// Inline parents cannot be edited safely by Codex's writer. Inline children
// must be cleared before replacing them with ordinary TOML tables.
fn edits(original: &Original, user: &Value, changes: &[(&str, Value)]) -> Result<Vec<Value>> {
    let text = std::str::from_utf8(original.bytes.as_deref().unwrap_or_default())?;
    let doc = text.parse::<toml_edit::DocumentMut>().ok();
    let mut edits = vec![];
    for (key, value) in changes {
        let (parent, name) = key.split_once('.').unwrap();
        let top = doc.as_ref().and_then(|d| d.get(parent));
        if top.is_some_and(toml_edit::Item::is_inline_table) {
            return Err(format!(
                "write {parent} as a [{parent}] table before changing this configuration"
            )
            .into());
        }
        let existing = &user[parent][name];
        let table = top
            .and_then(|t| t.get(name))
            .and_then(toml_edit::Item::as_table);
        let needs_clear =
            table.is_none_or(|t| t.is_dotted() || t.iter().any(|(_, v)| v.is_inline_table()));
        let edit = |v: &Value| json!({"keyPath":key,"value":v,"mergeStrategy":"replace"});
        if !value.is_null() && !existing.is_null() && needs_clear {
            edits.push(edit(&Value::Null));
        }
        edits.push(edit(value));
    }
    Ok(edits)
}

#[derive(PartialEq)]
pub(super) enum Change {
    Install,
    Update,
    Revert,
}

pub(super) fn change(paths: &Paths, bin: &Path, change: Change, agreed: &Value) -> Result<()> {
    let install = change != Change::Revert;
    let mut writer = Client::open(bin)?;
    let original = Original::load(&paths.config)?;
    let before = config(&mut writer, paths)?;
    let user = before.user;
    let selected = selection(&user);
    if selected != agreed {
        return Err("the status line changed; check Codex and try again".into());
    }
    let existing = server(&user);
    let (source, stored) = previous(paths)?;
    let mut changes = vec![];
    let mut old = stored.clone().unwrap_or_default();
    if install {
        if change == Change::Update && (!existing.is_object() || existing["enabled"] == false) {
            return Err("the registered provider changed during update".into());
        }
        let entry = entry(existing, &paths.staged(), change == Change::Update)?;
        if selected != &ours() {
            if !valid_selection(selected) {
                return Err("unrecognized status line selection".into());
            }
            old = selected.clone();
        }
        if existing != &entry || *selected != ours() {
            changes.push((SERVER, entry));
            changes.push((SELECTION, ours()));
        }
    } else {
        if !existing.is_null() {
            changes.push((SERVER, Value::Null))
        }
        if *selected == ours() {
            changes.push((SELECTION, old.clone()))
        }
    }
    let batch = edits(&original, &user, &changes)?;
    if !batch.is_empty() {
        paths.backup()?
    }
    let file = paths.state_file()?;
    if file.is_symlink() {
        return Err("refusing a symlinked provider state file".into());
    }
    let state = Original::load(&file)?;
    let save = install && (source != file || stored.as_ref() != Some(&old));
    if save {
        files::private_dir(&paths.state)?;
        let data = serde_json::to_string_pretty(&json!({"version":1,"previous":old}))? + "\n";
        files::atomic(&file, data.as_bytes(), None)?;
    }
    let mut written = None;
    let outcome = (|| -> Result<()> {
        let mut revision = None;
        if !batch.is_empty() {
            if files::read(&original.path)? != original.bytes
                || files::resolve(&paths.config)? != original.path
            {
                return Err("the configuration changed before writing".into());
            }
            let mut params = json!({"edits":batch});
            if let Some(version) = before.version {
                params["expectedVersion"] = Value::String(version)
            }
            let ack = writer.request("config/batchWrite", params)?;
            if !matches!(ack["status"].as_str(), Some("ok" | "okOverridden")) {
                return Err("Codex did not acknowledge the configuration change".into());
            }
            if let Some(version) = ack["version"].as_str().filter(|s| !s.is_empty())
                && let Some(file) = ack["filePath"].as_str()
                && files::resolve(Path::new(file))? == original.path
            {
                revision = Some(version.to_owned());
            }
        }
        // Codex acknowledges a proposed user layer. Bytes observed after the
        // reply alone may already include another writer's unrelated edits.
        let observed = files::read(&original.path)?;
        let mut fresh = Client::verification(bin)?;
        let checked = config(&mut fresh, paths)?;
        if revision.is_some() && revision == checked.version {
            written = Some(observed);
        }
        if install {
            confirm(&mut fresh, &checked.effective, &paths.staged())?
        } else if !server(&checked.user).is_null()
            || (*selected == ours() && selection(&checked.user) != &old)
        {
            return Err("Codex did not remove the registration".into());
        }
        if STOP.load(Ordering::Relaxed) {
            return Err("interrupted".into());
        }
        Ok(())
    })();
    drop(writer);
    if let Err(problem) = outcome {
        let current = files::read(&original.path)?;
        if current != original.bytes {
            if written.as_ref() != Some(&current)
                || comments(&current).ne(comments(&original.bytes))
            {
                return Err(format!("{problem}. Could not verify ownership of the current revision. Configuration left intact; inspect the backup and configuration").into());
            }
            if files::read(&original.path)? != current
                || files::resolve(&paths.config)? != original.path
            {
                return Err(format!(
                    "{problem}. Configuration changed during recovery; see the backup"
                )
                .into());
            }
            original.restore()?;
        }
        if save {
            state.restore()?
        }
        return Err(format!("{problem}. Codex settings restored").into());
    }
    if !install {
        if file.try_exists()? {
            fs::remove_file(file)?
        } else if stored.is_some() && !changes.is_empty() {
            fs::remove_file(source)?
        }
    }
    Ok(())
}

pub(super) fn preflight(paths: &Paths) -> Result<()> {
    edits(
        &Original::load(&paths.config)?,
        &Value::Null,
        &[(SERVER, Value::Null), (SELECTION, Value::Null)],
    )?;
    Ok(())
}
