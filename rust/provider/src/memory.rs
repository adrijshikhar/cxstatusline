//! Background memory sample. macOS counts active and wired pages as used.
use crate::background::Background;
use serde_json::{Value, json};
use std::time::Duration;

#[cfg(any(test, target_os = "macos"))]
fn vm_stat(text: &str) -> Option<u64> {
    let size = text
        .split_once("page size of ")?
        .1
        .split_once(" bytes")?
        .0
        .parse::<u64>()
        .ok()?;
    let pages = |prefix: &str| {
        text.lines()
            .find_map(|line| line.strip_prefix(prefix))?
            .trim()
            .trim_end_matches('.')
            .parse::<u64>()
            .ok()
    };
    if size == 0 {
        return None;
    }
    pages("Pages active:")?
        .checked_add(pages("Pages wired down:")?)?
        .checked_mul(size)
}

pub(crate) fn read(bg: &mut Background) -> Option<Value> {
    bg.sample(
        "memory".into(),
        Duration::from_secs(10),
        |_stop, _deadline| {
            let mut system = sysinfo::System::new().ok()?;
            system.refresh_memory();
            let total = system.total_memory();
            let used = total.saturating_sub(system.available_memory());
            #[cfg(target_os = "macos")]
            let used = crate::process::executable("vm_stat")
                .and_then(|path| {
                    crate::process::run(std::process::Command::new(path), None, _stop, _deadline)
                })
                .filter(|result| result.status == Some(0))
                .and_then(|result| vm_stat(&result.stdout))
                .unwrap_or(used)
                .min(total);
            Some(json!({"used":used,"total":total}))
        },
    )
}

#[test]
fn macos_page_size_and_counts() {
    let report = "Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages active: 12.\nPages wired down: 3.\n";
    assert_eq!(vm_stat(report), Some(15 * 16384));
    assert_eq!(vm_stat("Pages active: 7."), None);
    assert_eq!(vm_stat(&report.replace("12.", "bad")), None);
}
