//! A renderer only consumes supplied values. All process and filesystem access lives outside.
mod directory;
mod format;
mod speed;
mod timestamp;
mod widgets;

use crate::{layout, snapshot};
use serde_json::Value;
use time::OffsetDateTime;

#[derive(Default)]
pub struct Renderer {
    history: speed::History,
}

impl Renderer {
    pub fn draw(
        &mut self,
        settings: &Value,
        snapshot: &Value,
        facts: &Value,
        clock: OffsetDateTime,
    ) -> Value {
        let payload = snapshot::payload(snapshot, &facts["local"]);
        let lines = self.render(settings, &payload, facts, clock);
        layout::tree(
            settings,
            &lines,
            facts["width"].as_u64().map(|n| n as usize),
            payload["usage"]["context_used"].as_f64(),
        )
    }

    pub fn ansi(
        &mut self,
        settings: &Value,
        payload: &Value,
        facts: &Value,
        clock: OffsetDateTime,
    ) -> Vec<String> {
        let lines = self.render(settings, payload, facts, clock);
        layout::ansi(
            settings,
            &lines,
            facts["width"].as_u64().map(|n| n as usize),
            payload["usage"]["context_used"].as_f64(),
            false,
        )
    }

    fn render(
        &mut self,
        settings: &Value,
        payload: &Value,
        facts: &Value,
        clock: OffsetDateTime,
    ) -> Vec<Vec<layout::Rendered>> {
        let now = (clock.unix_timestamp_nanos() / 1_000_000) as i64;
        let rows = settings["lines"].as_array().expect("validated settings");
        let track = crate::widgets::items(settings).any(|(kind, _)| kind.is_speed());
        let speed = if track {
            self.history.record(payload, now)
        } else {
            None
        };
        let context = widgets::Context {
            settings,
            payload,
            facts,
            speed,
            now,
        };
        rows.iter()
            .map(|row| {
                let items = row.as_array().expect("validated row");
                let mut line: Vec<_> = items.iter().map(|w| context.widget(w)).collect();
                hide_decorations(items, &mut line);
                line
            })
            .collect()
    }
}

// Within a merged chain the nearest real widget on the right owns an icon.
// Trailing icons follow the last real widget on the left.
fn hide_decorations(items: &[Value], rendered: &mut [layout::Rendered]) {
    let separator = |w: &Value| matches!(w["type"].as_str(), Some("separator" | "flex-separator"));
    let mut start = 0;
    for (i, item) in items.iter().enumerate() {
        if !separator(item)
            && (item["merge"] == true || item["merge"] == "no-padding")
            && items.get(i + 1).is_some_and(|next| !separator(next))
        {
            continue;
        }
        let mut target = None;
        let mut last_target = None;
        for j in (start..=i).rev() {
            let w = &items[j];
            if !matches!(w["type"].as_str(), Some("custom-text" | "custom-symbol")) {
                target = Some(rendered[j].text.is_empty());
                if last_target.is_none() {
                    last_target = Some(j);
                    if target == Some(true) {
                        for k in j + 1..=i {
                            hide_if_opted_in(&items[k], &mut rendered[k]);
                        }
                    }
                }
            } else if target == Some(true) {
                hide_if_opted_in(w, &mut rendered[j]);
            }
        }
        start = i + 1;
    }
}
fn hide_if_opted_in(item: &Value, rendered: &mut layout::Rendered) {
    if item["metadata"]["hide"]
        .as_str()
        .is_some_and(|states| states.split(',').any(|s| s.trim() == "merge-target-hidden"))
    {
        rendered.text.clear();
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn draw(snapshot: &Value, items: &[Value], renderer: &mut Renderer) -> Value {
        let settings = json!({"lines":[items],"colorLevel":2,"flexMode":"full"});
        renderer.draw(
            &settings,
            snapshot,
            &Value::Null,
            OffsetDateTime::UNIX_EPOCH,
        )
    }
    fn run(model: Value) -> Value {
        let tree = draw(
            &json!({"thread":{"model":model}}),
            &[json!({"type":"model"})],
            &mut Renderer::default(),
        );
        tree["children"][0]["children"][0]["children"][0].clone()
    }

    #[test]
    fn model_precedence_and_empty_fallback() {
        let display = run(json!({"display_name":"Alpha (preview)", "id":"beta"}));
        assert_eq!(display["children"][0], "Model: Alpha");
        assert_eq!(display["props"]["color"], "#008787");
        let fallback = run(json!({"display_name":false, "id":"beta (test)"}));
        assert_eq!(fallback["children"][0], "Model: beta");
        let empty = run(json!({"display_name":"", "id":"beta"}));
        assert_eq!(empty["children"][0], "codex");
        assert!(empty["props"].get("color").is_none());
    }

    #[test]
    fn provider_keeps_directory_links_plain() {
        let settings = json!({"lines":[[
            {"type":"git-root-dir","metadata":{"linkToIDE":"vscode"}},
            {"type":"current-working-dir","metadata":{"linkTo":"file"}}
        ]]});
        let tree = Renderer::default()
            .draw(
                &settings,
                &json!({"thread":{"workspace":{"cwd":"/work/dir"}}}),
                &json!({"local":{"projectRoot":"/work/repo"}}),
                OffsetDateTime::UNIX_EPOCH,
            )
            .to_string();
        assert!(
            tree.contains("repo") && tree.contains("/work/dir"),
            "{tree}"
        );
        assert!(!tree.contains("://") && !tree.contains("\\u001b"), "{tree}");
    }

    #[test]
    fn drops_terminal_commands_and_never_inserts_a_spacer() {
        let name = "A\x1b]52;c;secret\x07B\u{9d}title\u{9c}C\x1b[2J\tD\x01\n\x1b[31mE\x1b[0m";
        assert_eq!(
            run(json!({"id":name}))["children"][0],
            "Model: ABC D[31mE[0m"
        );
    }

    #[test]
    fn oversized_model_is_cut_between_graphemes_and_loses_color() {
        let prefix = "x".repeat(16_384 - "Model: ".len() - 4);
        let model = run(json!({"id":format!("{prefix}👩‍🚀")}));
        assert_eq!(model["children"][0], format!("Model: {prefix}…"));
        assert!(model["props"].get("color").is_none());
    }

    #[test]
    fn window_speed_switches_units_at_exactly_one_thousand() {
        let settings = json!({"lines":[[{"type":"output-speed","metadata":{"windowSeconds":"600"}}]],"colorLevel":2,"flexMode":"full"});
        for (elapsed, expected) in [(2000, "Out: 1.0k t/s"), (2001, "Out: 999.5 t/s")] {
            let mut renderer = Renderer::default();
            let mut sample = |ms, output| {
                let snapshot = json!({"thread":{"usage":{"total":{"output_tokens":output}}}});
                let clock = OffsetDateTime::UNIX_EPOCH + time::Duration::milliseconds(ms);
                let tree = renderer.draw(&settings, &snapshot, &Value::Null, clock);
                tree["children"][0]["children"][0]["children"][0]["children"][0].clone()
            };
            sample(0, 0);
            assert_eq!(sample(elapsed, 2000), expected);
        }
    }

    #[test]
    fn missing_context_falls_back_to_totals_including_zero() {
        let mut renderer = Renderer::default();
        for (input, expected) in [(0, "Ctx: 0"), (2000, "Ctx: 2.5k")] {
            let snapshot = json!({"thread":{"usage":{"total":{"total_input_tokens":input,"output_tokens":input / 4}}}});
            let items = [
                "context-length",
                "context-bar",
                "context-percentage",
                "context-percentage-usable",
            ]
            .map(|kind| json!({"type":kind}));
            let tree = draw(&snapshot, &items, &mut renderer);
            let runs = &tree["children"][0]["children"][0]["children"];
            assert_eq!(runs[0]["children"][0], expected);
            let text = runs
                .as_array()
                .unwrap()
                .iter()
                .map(|r| r["children"][0].as_str().unwrap())
                .collect::<String>();
            for label in ["Context: [", "Ctx Used: ", "Ctx(u) Used: "] {
                assert!(text.contains(label), "{text}");
            }
        }
    }

    #[test]
    fn context_and_model_are_fresh_across_threads() {
        let mut facts = Renderer::default();
        let check = |id: usize, facts: &mut Renderer| {
            let name = format!("thread-{id}");
            let snapshot = json!({"thread":{"id":id.to_string(), "model":{"id":name},
            "usage":{"context":{"context_window_size":258400}}}});
            let tree = draw(
                &snapshot,
                &[json!({"type":"model"}), json!({"type":"context-window"})],
                facts,
            );
            let runs = &tree["children"][0]["children"][0]["children"];
            assert_eq!(runs[0]["children"][0], format!("Model: {name}"));
            assert_eq!(
                runs[1],
                json!({"type":"text","props":{"preserveWhitespace":true,"color":"#5f5f5f"},"children":["Win: 258.4k"]})
            );
        };
        for i in 0..300 {
            check(i, &mut facts);
        }
        check(0, &mut facts);
    }
}
