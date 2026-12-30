use super::*;
use crate::management::files::{atomic, read, resolve};
use std::{fs, path::Path};
use unicode_width::UnicodeWidthChar;

fn write(path: &Path, settings: &Value) -> Result<()> {
    let file = resolve(&std::path::absolute(path)?)?;
    fs::create_dir_all(file.parent().ok_or("missing parent directory")?)?;
    let perms = file.metadata().ok().map(|m| m.permissions());
    atomic(&file, format!("{settings:#}\n").as_bytes(), perms)
}

impl Editor {
    pub(super) fn load() -> Result<Self> {
        let file = crate::absolute_env("XDG_CONFIG_HOME")
            .unwrap_or(super::super::home()?.join(".config"))
            .join("cxstatusline/settings.json");
        Self::load_file(&file)
    }

    fn load_file(file: &Path) -> Result<Self> {
        let file = std::path::absolute(file)?;
        let target = resolve(&file)?;
        let loaded = read(&target)?;
        let settings = loaded
            .as_ref()
            .and_then(|raw| settings::parse(std::str::from_utf8(raw).ok()?));
        let invalid = loaded.is_some() && settings.is_none();
        let draft = settings.unwrap_or_else(|| settings::parse("{}").unwrap());
        let saved = if let Some(data) = loaded {
            data
        } else {
            let parent = target.parent().ok_or("missing directory")?;
            fs::create_dir_all(parent)?;
            let mut temp = tempfile::NamedTempFile::new_in(parent)?;
            let bytes = format!("{draft:#}\n").into_bytes();
            temp.write_all(&bytes)?;
            temp.as_file().sync_all()?;
            temp.persist_noclobber(&target)?;
            bytes
        };
        Ok(Editor {
            file,
            target,
            saved,
            warning_start: 0,
            warning_size: (0, 0),
            warning_next: Some(0),
            draft: draft.clone(),
            original: draft,
            page: Page::Main,
            index: 0,
            line: 0,
            widget: 0,
            moving: false,
            exit: false,
            notice: String::new(),
            confirm: invalid.then_some(Confirm::Replace),
            no: false,
            prompt: None,
            picker: Default::default(),
            imported: None,
            warnings: vec![],
            style: Default::default(),
        })
    }

    pub(super) fn save(&mut self, exit: bool) {
        self.go(Page::Main);
        let bytes = format!("{:#}\n", self.draft).into_bytes();
        if !resolve(&self.file).is_ok_and(|p| p == self.target)
            || !fs::read(&self.target).is_ok_and(|b| b == self.saved)
        {
            self.notice = "Could not save settings. The file changed. Reopen the editor.".into();
            return;
        }
        let perms = self.target.metadata().ok().map(|m| m.permissions());
        if settings::parse(&self.draft.to_string()).is_none()
            || atomic(&self.target, &bytes, perms).is_err()
        {
            self.notice = "Could not save settings.".into();
            return;
        }
        self.saved = bytes;
        self.original = self.draft.clone();
        self.notice = "Configuration saved.".into();
        self.exit = exit;
    }
    pub(super) fn export(&mut self, path: &str) -> Result<()> {
        if !std::path::absolute(path)?
            .parent()
            .is_some_and(Path::is_dir)
        {
            return Err("missing directory".into());
        }
        if resolve(&std::path::absolute(path)?)? == self.target {
            return Err("Use Save to change the current settings".into());
        }
        write(Path::new(path), &self.draft)?;
        self.go(Page::Main);
        self.notice = format!("Exported to {path}");
        Ok(())
    }
    pub(super) fn import(&mut self, path: &str) -> Result<()> {
        if path.trim().is_empty() {
            return Err("Enter a file path.".into());
        }
        let raw = fs::read_to_string(path).map_err(|_| "Could not read the selected file.")?;
        let data: Value = serde_json::from_str(&raw)
            .map_err(|_| "The selected file could not be parsed. Choose a valid JSON file.")?;
        let mut deferred = vec![];
        let mut commands = vec![];
        let mut cached = vec![];
        let invalid = "The selected file is not a supported preset.";
        let data = management::import::normalize(data, |kind| deferred.push(plain(kind)))
            .map_err(|_| invalid)?;
        for row in data["lines"].as_array().unwrap() {
            for item in row.as_array().unwrap() {
                if item["type"] == "custom-command"
                    && let Some(command) = item["commandPath"].as_str()
                {
                    if let Some(ms) = item["refreshMs"].as_u64() {
                        cached.push(format!("  {} (every {ms}ms)", plain(command)));
                    } else {
                        commands.push(format!("  {}", plain(command)));
                    }
                }
            }
        }
        self.imported = Some(data);
        self.warning_start = 0;
        self.warning_next = Some(0);
        self.warnings.clear();
        if !deferred.is_empty() {
            self.warnings.push(format!(
                "Deferred unsupported widgets: {}",
                deferred.join(", ")
            ));
        }
        for (label, rows) in [
            ("Commands that will run on every render:", commands),
            ("Cached commands (run in background):", cached),
        ] {
            if !rows.is_empty() {
                self.warnings.push(label.into());
                self.warnings.extend(rows);
            }
        }
        self.ask(Confirm::Import);
        Ok(())
    }

    pub(super) fn warning_rows(&self, width: u16) -> Vec<String> {
        let mut rows = vec![];
        for warning in &self.warnings {
            let mut line = String::new();
            let mut cols = 0;
            for c in warning.chars() {
                let n = c.width().unwrap_or_default();
                if cols + n > usize::from(width).max(1) {
                    rows.push(std::mem::take(&mut line));
                    cols = 0;
                }
                line.push(c);
                cols += n;
            }
            rows.push(line);
        }
        rows
    }
    pub(super) fn question(&self, q: Confirm) -> String {
        match q {
            Confirm::Replace => "Existing settings could not be parsed and have not been changed. Replace with defaults?".into(),
            Confirm::Save => "Save the current configuration and exit?".into(),
            Confirm::Discard if self.changed() => "Discard unsaved changes and exit?".into(),
            Confirm::Discard => "Exit without saving?".into(),
            Confirm::Delete => format!("Delete Line {}?", self.index + 1),
            Confirm::Clear => format!("Clear every widget from Line {}?", self.line + 1),
            Confirm::Import => "Apply this preset?".into(),
            Confirm::ClearStyles => "Clear all widget styling?".into(),
            Confirm::ManualSeparators => "Setting a default separator removes manual separators. Continue?".into(),
            Confirm::EnablePowerline => "Powerline mode uses its own separator system. Enable it?".into(),
            Confirm::Customize => "Confirm Customization — copy theme colors to each widget?".into(),
            Confirm::Fonts => "Install Powerline fonts?".into(),
        }
    }
    pub(super) fn confirm_key(&mut self, confirm: Confirm, key: Key) {
        if matches!(key, Key::Up | Key::Down) {
            self.no = !self.no;
            return;
        }
        if !matches!(key, Key::Enter | Key::Esc) {
            return;
        }
        if confirm == Confirm::Import
            && key == Key::Enter
            && let Some(next) = self.warning_next
        {
            self.warning_start = next;
            self.no = false;
            return;
        }
        self.confirm = None;
        let yes = key == Key::Enter && !self.no;
        match confirm {
            Confirm::Replace => self.exit = !yes,
            Confirm::Save if yes => self.save(true),
            Confirm::Discard if yes => self.exit = true,
            Confirm::Delete if yes => {
                let rows = self.draft["lines"].as_array_mut().unwrap();
                rows.remove(self.index);
                self.index = self.index.min(rows.len() - 1);
            }
            Confirm::Clear if yes => {
                self.row_mut().clear();
                self.widget = 0;
            }
            Confirm::Import => {
                self.go(Page::Main);
                if yes && let Some(next) = self.imported.take() {
                    self.draft = next;
                    self.save(false);
                    if self.notice == "Configuration saved." {
                        self.notice = "Imported configuration.".into();
                    }
                }
            }
            Confirm::ClearStyles if yes => {
                for item in self.row_mut() {
                    style::reset(item);
                }
            }
            Confirm::ManualSeparators if yes => {
                for row in self.draft["lines"].as_array_mut().unwrap() {
                    row.as_array_mut()
                        .unwrap()
                        .retain(|w| w["type"] != "separator");
                }
                self.draft["defaultSeparator"] = json!(self.style.entry);
            }
            Confirm::EnablePowerline if yes => self.enable_powerline(),
            Confirm::Customize if yes => self.customize(),
            Confirm::Fonts if yes => self.font_install(),
            Confirm::Save | Confirm::Discard => self.go(Page::Main),
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn press(editor: &mut Editor, keys: &[Key]) {
        for &key in keys {
            editor.key(KeyEvent::new(key, KeyModifiers::NONE));
        }
    }

    #[test]
    fn font_shortcut_offers_installation_only_on_supported_platforms() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let mut editor = Editor::load_file(&dir.path().join("settings.json"))?;
        press(&mut editor, &[Key::Down, Key::Down, Key::Enter]);
        let setup = editor.frame(80, 24).join("\n");
        press(&mut editor, &[Key::Char('i')]);
        if cfg!(any(target_os = "macos", target_os = "linux")) {
            assert!(setup.contains("(i) install Powerline fonts"));
            assert!(editor.confirm == Some(Confirm::Fonts));
            press(&mut editor, &[Key::Esc]);
            // Exercise the help screen on Unix too, without starting the installer.
            editor.page = Page::FontHelp;
        } else {
            assert!(setup.contains("(i) manual Powerline font setup"));
            assert!(editor.page == Page::FontHelp);
            assert!(editor.confirm.is_none());
        }
        let help = editor.frame(80, 24).join("\n");
        assert!(help.contains("https://github.com/powerline/fonts"));
        assert!(help.contains("select Install"));
        press(&mut editor, &[Key::Esc]);
        assert!(editor.page == Page::Powerline);
        assert!(!editor.changed());
        Ok(())
    }

    #[test]
    fn saving_partial_separator_hex_then_opening_empty_cap_discards_input() -> Result<()> {
        use Key::{Char, Down, Enter};
        let dir = tempfile::tempdir()?;
        let mut editor = Editor::load_file(&dir.path().join("settings.json"))?;
        editor.enable_powerline();
        let original = editor.draft.clone();
        press(
            &mut editor,
            &[Down, Down, Enter, Enter, Char('h'), Char('4'), Char('1')],
        );
        assert!(editor.style.hex_shape);
        editor.key(KeyEvent::new(Char('s'), KeyModifiers::CONTROL));
        assert!(editor.page == Page::Main);
        assert!(!editor.style.hex_shape);
        assert!(editor.style.entry.is_empty());
        press(&mut editor, &[Down, Down, Enter, Down, Enter, Enter]);
        assert!(editor.page == Page::Shapes);
        assert_eq!(editor.draft, original);
        press(&mut editor, &[Char('a')]);
        assert_eq!(editor.draft["powerline"]["startCaps"], json!(["\u{e0b2}"]));
        Ok(())
    }

    #[test]
    fn saving_from_background_hex_leaves_the_next_color_edit_on_foreground() -> Result<()> {
        use Key::{Char, Down, Enter, Right};
        let dir = tempfile::tempdir()?;
        let mut editor = Editor::load_file(&dir.path().join("settings.json"))?;
        press(
            &mut editor,
            &[Down, Enter, Enter, Char('f'), Char('h'), Char('a')],
        );
        assert!(editor.page == Page::Hex);
        editor.key(KeyEvent::new(Char('s'), KeyModifiers::CONTROL));
        assert!(editor.page == Page::Main);
        let prior = editor.draft["lines"][0][0].clone();
        press(&mut editor, &[Down, Enter, Enter, Right]);
        assert_ne!(editor.item()["color"], prior["color"]);
        assert_eq!(editor.item()["backgroundColor"], prior["backgroundColor"]);
        Ok(())
    }

    #[test]
    fn stale_draft_never_overwrites_repaired_or_deleted_settings() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("settings.json");
        fs::write(&path, "{invalid")?;
        let mut editor = Editor::load_file(&path)?;
        assert!(editor.confirm == Some(Confirm::Replace));
        fs::write(&path, "{}")?;
        editor.confirm_key(Confirm::Replace, Key::Enter);
        editor.save(true);
        assert!(!editor.exit);
        assert_eq!(fs::read_to_string(&path)?, "{}");
        let mut editor = Editor::load_file(&path)?;
        fs::remove_file(&path)?;
        editor.save(true);
        assert!(!path.exists());
        Ok(())
    }
    #[cfg(unix)]
    #[test]
    fn save_preserves_symlinks_and_checks_their_targets() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let target = dir.path().join("settings.json");
        let path = dir.path().join("link");
        std::os::unix::fs::symlink("settings.json", &path)?;
        let mut editor = Editor::load_file(&path)?;
        editor.draft["globalBold"] = true.into();
        editor.save(false);
        assert!(path.is_symlink());
        assert!(fs::read_to_string(&target)?.contains("\"globalBold\": true"));
        let other = dir.path().join("other");
        fs::copy(&target, &other)?;
        fs::remove_file(&path)?;
        std::os::unix::fs::symlink("other", &path)?;
        editor.draft["globalBold"] = false.into();
        editor.save(true);
        assert!(!editor.exit);
        assert_eq!(fs::read(&target)?, fs::read(&other)?);
        Ok(())
    }
    #[test]
    fn review_commands_before_accepting_shorthand_layout() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let mut editor = Editor::load_file(&dir.path().join("settings.json"))?;
        let source = dir.path().join("preset.json");
        let marker = dir.path().join("executed");
        let command = format!("touch '{}' # \x1b[2J", marker.display());
        fs::write(
            &source,
            json!({"lines":[["model",{"type":"custom-command","commandPath":command}]]})
                .to_string(),
        )?;
        editor.import(source.to_str().unwrap())?;
        assert_eq!(
            editor.imported.as_ref().unwrap()["lines"][0][0]["type"],
            "model"
        );
        assert_eq!(
            editor.imported.as_ref().unwrap()["lines"][0][1]["id"],
            "import-0-1"
        );
        let rows = editor.frame(38, 9);
        assert!(rows.iter().any(|s| s.contains("Enter for more")));
        assert!(rows.iter().all(|s| !s.contains("Apply this preset?")));
        assert!(editor.warnings.iter().all(|s| !s.contains('\x1b')));
        editor.confirm_key(Confirm::Import, Key::Esc);
        assert!(!marker.exists());
        assert!(!editor.changed());
        Ok(())
    }

    fn pick(editor: &mut Editor, name: &str) {
        press(editor, &[Key::Right]);
        for c in name.chars() {
            press(editor, &[Key::Char(c)]);
        }
    }

    #[test]
    fn imported_commands_require_a_command_widget_even_after_editing() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let file = dir.path().join("settings.json");
        let mut editor = Editor::load_file(&file)?;
        let source = dir.path().join("preset.json");
        fs::write(
            &source,
            json!({"lines":[[
                {"type":"model","commandPath":"echo hidden","timeout":120,"refreshMs":5000},
                {"type":"custom-command","commandPath":"echo reviewed","refreshMs":5000}
            ]]})
            .to_string(),
        )?;
        editor.import(source.to_str().unwrap())?;
        let frame = editor.frame(100, 24).join("\n");
        assert!(frame.contains("echo reviewed"));
        assert!(!frame.contains("echo hidden"));
        press(&mut editor, &[Key::Enter]);
        assert_eq!(editor.item(), &json!({"id":"import-0-0","type":"model"}));
        // Also guard against an older settings file that retained dormant fields.
        editor.item_mut()["commandPath"] = "echo stale".into();
        editor.page = Page::Items;
        pick(&mut editor, "custom command");
        assert!(editor.preview()["lines"][0][0].get("commandPath").is_none());
        press(&mut editor, &[Key::Enter]);
        editor.save(false);
        assert_eq!(editor.notice, "Configuration saved.");
        let loaded = Editor::load_file(&file)?;
        assert_eq!(
            loaded.item(),
            &json!({"id":"import-0-0","type":"custom-command"})
        );
        assert_eq!(loaded.row()[1]["commandPath"], "echo reviewed");
        Ok(())
    }

    #[test]
    fn changing_type_clears_only_the_label_in_preview_and_on_accept() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let mut editor = Editor::load_file(&dir.path().join("settings.json"))?;
        editor.page = Page::Items;
        let original =
            json!({"type":"tokens-input","id":"a","metadata":{"label":"In","hide":"zero"}});
        *editor.item_mut() = original.clone();
        pick(&mut editor, "tokens output");
        let expected = json!({"type":"tokens-output","id":"a","metadata":{"hide":"zero"}});
        assert_eq!(editor.preview()["lines"][0][0], expected);
        press(&mut editor, &[Key::Esc, Key::Esc]);
        assert_eq!(editor.item(), &original);
        pick(&mut editor, "tokens input");
        assert_eq!(editor.preview()["lines"][0][0], original);
        press(&mut editor, &[Key::Enter]);
        assert_eq!(editor.item(), &original);
        pick(&mut editor, "tokens output");
        press(&mut editor, &[Key::Enter]);
        assert_eq!(editor.item(), &expected);
        Ok(())
    }
}
