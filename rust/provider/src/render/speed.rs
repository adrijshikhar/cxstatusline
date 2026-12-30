//! Speed state belongs to one renderer. A single sample feeds every speed widget.
use crate::widgets::Kind;
use serde_json::Value;
use std::collections::VecDeque;

#[derive(Clone, Copy)]
struct Sample {
    ms: i64,
    input: f64,
    output: f64,
}

impl Sample {
    fn delta(self, older: Sample) -> Self {
        Self {
            ms: self.ms - older.ms,
            input: (self.input - older.input).max(0.),
            output: (self.output - older.output).max(0.),
        }
    }
}

pub(super) struct Session {
    id: String,
    start: String,
    last: Sample,
    active: Sample,
    samples: VecDeque<Sample>,
}

impl Session {
    pub fn rate(&self, kind: Kind, window: i64) -> Option<f64> {
        let counts = if window > 0 {
            let current = *self.samples.back()?;
            let start = *self
                .samples
                .iter()
                .find(|s| s.ms >= current.ms - window.min(3600) * 1000)?;
            let delta = current.delta(start);
            if delta.ms < 1000 {
                return None;
            }
            delta
        } else {
            self.active
        };
        let value = match kind {
            Kind::InputSpeed => counts.input,
            Kind::OutputSpeed => counts.output,
            Kind::TotalSpeed => counts.input + counts.output,
            _ => return None,
        };
        (counts.ms > 0 && value > 0.).then(|| value * 1000. / counts.ms as f64)
    }
}

#[derive(Default)]
pub(super) struct History(VecDeque<Session>);

impl History {
    pub fn record(&mut self, payload: &Value, ms: i64) -> Option<&Session> {
        let id = payload["session"]["id"].as_str().unwrap_or("default");
        let start = payload["session"]["started_at"]
            .as_str()
            .unwrap_or_default();
        let usage = &payload["usage"];
        let input = usage["input_tokens"].as_f64();
        let output = usage["output_tokens"].as_f64();
        if input.is_none() && output.is_none() {
            return None;
        }
        let next = Sample {
            ms,
            input: input.unwrap_or_default(),
            output: output.unwrap_or_default(),
        };
        let mut session = self
            .0
            .iter()
            .position(|s| s.id == id)
            .and_then(|i| self.0.remove(i))
            .filter(|s| s.start == start)
            .unwrap_or_else(|| Session {
                id: id.into(),
                start: start.into(),
                last: next,
                active: Sample {
                    ms: 0,
                    input: 0.,
                    output: 0.,
                },
                samples: VecDeque::new(),
            });
        let delta = next.delta(session.last);
        if delta.ms >= 200 && (delta.input > 0. || delta.output > 0.) {
            if delta.input <= 100. * delta.ms as f64 && delta.output <= 10. * delta.ms as f64 {
                session.active.input += delta.input;
                session.active.output += delta.output;
                session.active.ms += delta.ms;
                session.last = next;
            }
        } else if next.input == session.last.input
            && next.output == session.last.output
            && (payload["session"]["run_state"] == "ready" || delta.ms >= 5000)
        {
            session.last = next;
        }
        session
            .samples
            .retain(|s| s.ms != ms && ms - s.ms <= 125_000);
        session.samples.push_back(next);
        self.0.push_back(session);
        if self.0.len() > 200 {
            self.0.pop_front();
        }
        self.0.back()
    }
}

#[test]
fn isolate_threads_and_ignore_idle_gaps() {
    let mut history = History::default();
    let sample = |id: usize, output: usize| serde_json::json!({"session":{"id":id.to_string(),"run_state":"ready"},"usage":{"output_tokens":output}});
    history.record(&sample(1, 100), 0);
    history.record(&sample(2, 300), 1000);
    history.record(&sample(1, 100), 20000);
    let s = history.record(&sample(1, 200), 22000).unwrap();
    assert_eq!(s.rate(Kind::OutputSpeed, 0), Some(50.));
    assert_eq!(s.rate(Kind::OutputSpeed, 1), None);
    for id in 3..250 {
        history.record(&sample(id, 0), 23000);
    }
    assert_eq!(history.0.len(), 200);
    assert_eq!(
        history
            .record(&sample(1, 300), 25000)
            .unwrap()
            .rate(Kind::OutputSpeed, 0),
        None
    );
}
