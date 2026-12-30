//! Consume JSONL emitted by test/native/provider-oracle.ts. Never linked into the provider.
use cxstatusline_provider::{settings, snapshot};
use serde_json::Value;
use std::io::{self, BufRead};

// JavaScript represents both JSON integers and floating point literals as Number.
fn normalize(value: &mut Value) {
    match value {
        Value::Number(n) => *value = Value::from(n.as_f64().unwrap()),
        Value::Array(a) => a.iter_mut().for_each(normalize),
        Value::Object(o) => o.values_mut().for_each(normalize),
        _ => {}
    }
}

fn main() {
    let mut count = 0;
    for line in io::stdin().lock().lines() {
        let case: Value = serde_json::from_str(&line.unwrap()).unwrap();
        let mut actual = match case["kind"].as_str().unwrap() {
            "snapshot" => snapshot::payload(&case["snapshot"], &case["local"]),
            "settings" => settings::parse(case["source"].as_str().unwrap()).unwrap_or_default(),
            kind => panic!("unknown fixture {kind}"),
        };
        let mut expected = case.get("expected").expect("missing expected").clone();
        normalize(&mut actual);
        normalize(&mut expected);
        assert_eq!(actual, expected, "{} {}", case["kind"], case["name"]);
        count += 1;
    }
    assert!(count > 0, "no fixtures received");
    println!("{count} provider cases matched");
}
