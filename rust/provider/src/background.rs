//! Bounded stale-while-refresh cache. Reads never wait for a worker.
use serde_json::Value;
use std::collections::VecDeque;

use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

const CAPACITY: usize = 200;
const MAX_JOBS: usize = 8;

struct Entry {
    key: String,
    ttl: Duration,
    revision: u64,
    started: Instant,
    finished: Instant,
    failures: u32,
    job: Option<JoinHandle<(Instant, Option<Value>)>>,
    value: Option<Value>,
}

impl Entry {
    fn due(&self, now: Instant, revision: u64) -> bool {
        if self.job.is_some() {
            return false;
        }
        if self.failures > 0 {
            let wait = (self.ttl * (1 << self.failures.min(4))).min(Duration::from_secs(60));
            return now.duration_since(self.finished) >= wait;
        }
        now.duration_since(self.finished) > self.ttl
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
    pub fn sample(
        &mut self,
        key: String,
        ttl: Duration,
        task: impl FnOnce(&AtomicBool, Instant) -> Option<Value> + Send + 'static,
    ) -> Option<Value> {
        self.get(key, ttl, 0, task)
    }
    pub fn get(
        &mut self,
        key: String,
        ttl: Duration,
        revision: u64,
        task: impl FnOnce(&AtomicBool, Instant) -> Option<Value> + Send + 'static,
    ) -> Option<Value> {
        for entry in &mut self.entries {
            entry.poll();
        }
        let now = Instant::now();
        let mut entry = if let Some(index) = self.entries.iter().position(|e| e.key == key) {
            self.entries.remove(index)?
        } else {
            if self.entries.len() == CAPACITY {
                let oldest = self.entries.iter().position(|e| e.job.is_none())?;
                self.entries.remove(oldest);
            }
            Entry {
                key,
                ttl,
                started: now,
                finished: now,
                revision,
                failures: 0,
                job: None,
                value: None,
            }
        };
        entry.ttl = ttl;
        if entry.job.is_none()
            && ((entry.value.is_none() && entry.failures == 0) || entry.due(now, revision))
            && self.entries.iter().filter(|e| e.job.is_some()).count() < MAX_JOBS
        {
            let stop = Arc::clone(&self.stop);

            entry.started = now;
            entry.revision = revision;
            entry.job = thread::Builder::new()
                .spawn(move || {
                    let result = task(&stop, now + Duration::from_secs(10));
                    (Instant::now(), result)
                })
                .ok();
        }
        let value = entry.value.clone();
        self.entries.push_back(entry);
        value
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
    fn eviction_skips_pending_refresh_and_reads_share_its_stale_value() {
        let mut cache = Background::default();
        let (release, wait) = std::sync::mpsc::channel();
        let ttl = Duration::from_secs(60);
        let now = Instant::now();
        let cached = |id: usize| Entry {
            key: id.to_string(),
            ttl,
            revision: 0,
            started: now - Duration::from_secs(2),
            finished: now,
            failures: 0,
            job: None,
            value: Some(Value::from(id)),
        };
        cache.entries.push_back(cached(0));
        let stale = cache.get("0".into(), ttl, 1, move |_, _| wait.recv().ok());
        assert_eq!(stale, Some(Value::from(0)));
        let refresh = cache.entries[0].job.as_ref().unwrap().thread().id();

        // Fill the remaining slots without starting 199 unrelated threads.
        cache.entries.extend((1..CAPACITY).map(cached));
        cache.sample("new".into(), ttl, |_, _| Some(Value::from("other")));
        assert_eq!(cache.entries.len(), 200);
        assert_eq!(cache.entries[0].key, "0");
        assert_eq!(cache.entries[1].key, "2");

        let again = cache.get("0".into(), ttl, 1, |_, _| Some(Value::from("duplicate")));
        assert_eq!(again, stale);
        let job = cache.entries.back().unwrap().job.as_ref().unwrap();
        assert_eq!(job.thread().id(), refresh);
        release.send(Value::from("updated")).unwrap();

        let deadline = Instant::now() + Duration::from_secs(5);
        while cache
            .entries
            .iter()
            .filter_map(|e| e.job.as_ref())
            .any(|job| !job.is_finished())
        {
            assert!(Instant::now() < deadline, "cache workers did not finish");
            thread::yield_now();
        }
        assert_eq!(
            cache.sample("new".into(), ttl, |_, _| None),
            Some(Value::from("other"))
        );
        assert_eq!(
            cache.get("0".into(), ttl, 1, |_, _| None),
            Some(Value::from("updated"))
        );
        assert!(cache.entries.iter().all(|e| e.job.is_none()));
    }

    #[test]
    fn revision_throttle_ttl_and_failure_backoff() {
        const TTL: Duration = Duration::from_secs(5);
        let now = Instant::now();
        let mut entry = Entry {
            key: String::new(),
            ttl: TTL,
            revision: 1,
            started: now,
            finished: now,
            failures: 0,
            job: None,
            value: Some(Value::from("main")),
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
