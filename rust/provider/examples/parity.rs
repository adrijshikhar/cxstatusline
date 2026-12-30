//! Consume JSONL emitted by test/native/provider-oracle.ts. Never linked into the provider.
use cxstatusline_provider::{render::Renderer, settings, snapshot, widgets::Kind};
use serde_json::{Value, json};
use std::io::{self, BufRead};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};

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
    let mut failures = 0;
    let mut names = Vec::new();
    let mut complete = false;
    let mut check_catalog = false;
    for line in io::stdin().lock().lines() {
        assert!(!complete, "unexpected input after trailer");
        let case: Value = serde_json::from_str(&line.unwrap()).unwrap();
        if case["kind"] == "end" {
            assert_eq!(
                case["names"],
                Value::Array(std::mem::take(&mut names)),
                "fixture list changed in transit"
            );
            if check_catalog {
                let catalog: Vec<_> = Kind::ALL
                    .iter()
                    .map(|kind| {
                        json!({
                            "id":kind.id(), "color":kind.color(), "label":kind.label(),
                        })
                    })
                    .collect();
                assert_eq!(
                    case["catalog"],
                    Value::Array(catalog),
                    "widget catalog differs from WIDGET_MANIFEST"
                );
            }
            complete = true;
            continue;
        }
        names.push(case["name"].clone());
        if case["kind"] == "render" {
            let mut renderer = Renderer::default();
            let settings =
                settings::parse(&case["settings"].to_string()).expect("valid fixture settings");
            let reads = case["reads"].as_array().unwrap();
            assert_eq!(reads.len(), 2, "expected initial and updated trees");
            for read in reads {
                let clock = OffsetDateTime::parse(read["now"].as_str().unwrap(), &Rfc3339).unwrap();
                let mut actual = renderer.draw(&settings, &read["snapshot"], &case["facts"], clock);
                let mut expected = read.get("expected").expect("reference tree").clone();
                normalize(&mut actual);
                normalize(&mut expected);
                if actual != expected {
                    eprintln!(
                        "mismatch {} at {}\nactual: {}\nexpected: {}",
                        case["name"], read["now"], actual, expected
                    );
                    failures += 1;
                }
                count += 1;
            }
            continue;
        }
        check_catalog = true;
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
    assert!(complete, "missing fixture trailer");
    assert_eq!(failures, 0, "mismatched render cases");
    assert!(count > 0, "no fixtures received");
    println!("{count} provider cases matched");
}
