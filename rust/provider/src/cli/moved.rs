pub const MOVED: &str =
    "cxstatusline no longer needs a patched Codex. Run `cxstatusline install` to move over.";
const VERSION: &str = "cxstatusline uses the Codex you have, so install the version of Codex you want (0.178.0 or later), then run `cxstatusline install`.";
pub fn removed(cmd: &str, flags: &[String]) -> Option<String> {
    let version = flags
        .iter()
        .any(|f| f == "--codex-version" || f.starts_with("--codex-version="));
    let first = flags.first().map(String::as_str);
    let mut typed = cmd.to_owned();
    let message = match cmd {
        "patch" => {
            "cxstatusline no longer builds Codex. Run `cxstatusline install` to show the footer in your own Codex."
        }
        "policy" => "cxstatusline no longer rebuilds Codex, so update Codex whenever you like.",
        "hook" if first == Some("uninstall") => {
            typed.push_str(" uninstall");
            "Run `cxstatusline revert`, which takes the old hook out."
        }
        "hook" if first == Some("install") => {
            typed.push_str(" install");
            "The footer needs no hook. Run `cxstatusline install` to show the footer in your own Codex."
        }
        "install" if flags.iter().any(|f| f == "--compile") => {
            typed.push_str(" --compile");
            "Run `cxstatusline install`: it uses your own Codex, so nothing is compiled."
        }
        "install" | "update" if version => {
            typed.push_str(" --codex-version");
            VERSION
        }
        "update" => {
            let flag = flags
                .iter()
                .find(|f| matches!(f.as_str(), "--compile" | "--force" | "-y" | "--yes"))?;
            typed.push(' ');
            typed.push_str(flag);
            "`cxstatusline update` updates cxstatusline itself; update Codex the way you installed it."
        }
        _ => return None,
    };
    Some(format!(
        "`cxstatusline {typed}` was removed in 0.27.0. {message}"
    ))
}
