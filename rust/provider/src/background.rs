//! Read cached Git facts without waiting for a process. Only the directory is shared
//! between threads; the provider never stores a conversation's snapshot or rendered tree.
use crate::git::{self, Git};
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

const CAPACITY: usize = 200;
const MAX_JOBS: usize = 8;
const TTL: Duration = Duration::from_secs(5);

#[derive(Clone, Copy, PartialEq)]
pub enum Query {
    Branch,
    Changes,
}

#[derive(Clone)]
pub enum Fact {
    Branch(String),
    Changes(u64, u64),
    Outside,
}

struct Entry {
    cwd: PathBuf,
    query: Query,
    revision: u64,
    started: Instant,
    finished: Instant,
    failures: u32,
    job: Option<JoinHandle<(Instant, Option<Fact>)>>,
    value: Option<Fact>,
}

impl Entry {
    fn due(&self, now: Instant, revision: u64) -> bool {
        if self.job.is_some() {
            return false;
        }
        if self.failures > 0 {
            let wait = (TTL * (1 << self.failures.min(4))).min(Duration::from_secs(60));
            return now.duration_since(self.finished) >= wait;
        }
        now.duration_since(self.finished) > TTL
            || (self.revision != revision
                && now.duration_since(self.started) >= Duration::from_secs(1))
    }

    fn poll(&mut self) {
        if self.job.as_ref().is_some_and(JoinHandle::is_finished) {
            let (finished, result) = self
                .job
                .take()
                .unwrap()
                .join()
                .unwrap_or_else(|_| (Instant::now(), None));
            self.finished = finished;
            if result.is_some() {
                self.failures = 0;
                self.value = result;
            } else {
                self.failures += 1;
            }
        }
    }
}

#[derive(Default)]
pub struct Background {
    entries: VecDeque<Entry>,
    stop: Arc<AtomicBool>,
}

impl Background {
    pub fn get(&mut self, cwd: Option<&Path>, query: Query, revision: u64) -> Option<Fact> {
        let Some(cwd) = cwd.filter(|dir| dir.is_absolute()) else {
            return Some(Fact::Outside);
        };
        for entry in &mut self.entries {
            entry.poll();
        }
        let now = Instant::now();
        let mut entry = if let Some(index) = self
            .entries
            .iter()
            .position(|e| e.cwd == cwd && e.query == query)
        {
            self.entries.remove(index)?
        } else {
            if self.entries.len() == CAPACITY {
                let oldest = self.entries.iter().position(|e| e.job.is_none())?;
                self.entries.remove(oldest);
            }
            Entry {
                cwd: cwd.to_owned(),
                query,
                started: now,
                finished: now,
                revision,
                failures: 0,
                job: None,
                value: None,
            }
        };
        if entry.job.is_none()
            && ((entry.value.is_none() && entry.failures == 0) || entry.due(now, revision))
            && self.entries.iter().filter(|e| e.job.is_some()).count() < MAX_JOBS
        {
            let stop = Arc::clone(&self.stop);
            let folder = cwd.to_owned();
            entry.started = now;
            entry.revision = revision;
            entry.job = thread::Builder::new()
                .spawn(move || {
                    let result = lookup(&folder, query, &stop, now + Duration::from_secs(10));
                    (Instant::now(), result)
                })
                .ok();
        }
        let value = entry.value.clone();
        self.entries.push_back(entry);
        value
    }
}

fn lookup(cwd: &Path, query: Query, stop: &AtomicBool, deadline: Instant) -> Option<Fact> {
    let redirected = ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR"]
        .iter()
        .any(|k| std::env::var_os(k).is_some());
    if !redirected
        && let Ok(dir) = cwd.canonicalize()
        && !dir.ancestors().any(|dir| {
            [".git", "HEAD"]
                .iter()
                .any(|m| dir.join(m).symlink_metadata().is_ok())
        })
    {
        return Some(Fact::Outside);
    }
    let bin = git::executable()?;
    let git = Git {
        bin: &bin,
        cwd,
        stop,
        deadline,
    };
    match query {
        Query::Branch => git.branch().map(Fact::Branch),
        Query::Changes => git.changes().map(|(a, d)| Fact::Changes(a, d)),
    }
}

impl Drop for Background {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        for job in self.entries.iter_mut().filter_map(|e| e.job.take()) {
            let _ = job.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn revision_throttle_ttl_and_failure_backoff() {
        let now = Instant::now();
        let mut entry = Entry {
            cwd: PathBuf::new(),
            query: Query::Branch,
            revision: 1,
            started: now,
            finished: now,
            failures: 0,
            job: None,
            value: Some(Fact::Branch("main".into())),
        };
        assert!(!entry.due(now + Duration::from_millis(999), 2));
        assert!(entry.due(now + Duration::from_secs(1), 2));
        assert!(!entry.due(now + TTL, 1));
        assert!(entry.due(now + TTL + Duration::from_millis(1), 1));
        entry.failures = 1;
        assert!(!entry.due(now + TTL, 2));
        assert!(entry.due(now + TTL * 2, 2));
        entry.failures = 100;
        assert!(entry.due(now + Duration::from_secs(60), 2));
    }
}
