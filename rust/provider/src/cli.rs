//! Command routing shared by npm and direct native installs.
mod cache;
mod editor;
mod moved;
mod payload;
mod render;
mod update;
use std::{
    env,
    io::{self, Read},
    path::PathBuf,
};
pub const USAGE: &str = include_str!("cli/usage.txt");

fn home() -> Result<PathBuf, &'static str> {
    crate::home().ok_or("HOME is not set; cannot resolve cxstatusline paths")
}
fn stdin() -> String {
    let mut raw = Vec::new();
    let _ = io::stdin().read_to_end(&mut raw);
    String::from_utf8_lossy(&raw).into_owned()
}
fn usage() -> i32 {
    eprint!("{USAGE}");
    2
}

pub fn run() -> i32 {
    let args = env::args_os()
        .skip(1)
        .map(|arg| arg.to_string_lossy().into_owned())
        .collect::<Vec<_>>();
    let Some((name, flags)) = args.split_first() else {
        use std::io::IsTerminal;
        return if io::stdin().is_terminal() && io::stdout().is_terminal() {
            editor::run()
        } else {
            usage()
        };
    };
    if let Some(message) = moved::removed(name, flags) {
        eprintln!("{message}");
        return 2;
    }
    match name.as_str() {
        "--version" | "-V" => {
            println!("cxstatusline {}", env!("CXSTATUSLINE_VERSION"));
            0
        }
        "provider" => crate::provider::run(),
        "hook" if flags.is_empty() => {
            let _ = stdin();
            if crate::management::has_patched_setup() {
                println!("{}", serde_json::json!({"systemMessage":moved::MOVED}));
            }
            0
        }
        "hook" if flags == ["acquire"] => 0,
        "upgrade" => {
            println!("{}", moved::MOVED);
            0
        }
        "render" => render::run(&stdin()),
        "--internal-refresh-command" => flags.first().map_or(2, |key| cache::refresh(key)),
        "install" if flags.iter().any(|f| !matches!(f.as_str(), "-y" | "--yes")) => usage(),
        "--internal-update-if-active" if flags.is_empty() => crate::management::run(&args),
        "install" | "doctor" | "revert" | "import" => crate::management::run(&args),
        "update" => update::run(flags),
        _ => usage(),
    }
}
