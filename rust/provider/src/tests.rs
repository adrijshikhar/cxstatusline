use super::*;
use std::io::BufReader;

#[test]
fn ignores_non_requests_and_an_unterminated_last_line() {
    let input = concat!(
        " \nnull\n[]\n",
        "{\"method\":\"ping\"}\n",
        "{\"id\":true,\"method\":\"ping\"}\n",
        "{\"id\":1,\"result\":{}}\n",
        "{\"id\":null,\"method\":\"ping\"}\r\n",
        "{\"id\":2,\"method\":\"ping\"}",
    );
    let mut output = vec![];
    serve(input.as_bytes(), &mut output).unwrap();
    assert_eq!(output, b"{\"jsonrpc\":\"2.0\",\"id\":null,\"result\":{}}\n");
}

#[test]
fn skips_deep_ids_and_recovers_after_errors_and_split_utf8() {
    let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
    let input = format!(
        "{{\"id\":{deep},\"method\":\"ping\"}}\n{{bad\n\
         {{\"id\":1,\"method\":\"__proto__\"}}\n\
         {{\"id\":\"😀\u{2028}\u{2029}\",\"method\":\"ping\"}}\n"
    );
    let mut output = vec![];
    serve(BufReader::with_capacity(1, input.as_bytes()), &mut output).unwrap();
    let replies = serde_json::Deserializer::from_slice(&output)
        .into_iter::<Value>()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    assert_eq!(
        replies,
        [
            json!({"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}),
            json!({"jsonrpc":"2.0","id":1,"error":{"code":-32601,"message":"Method not found: __proto__"}}),
            json!({"jsonrpc":"2.0","id":"😀\u{2028}\u{2029}","result":{}}),
        ]
    );
}

fn run(model: Value) -> Value {
    let tree = render::tree(
        &json!({"thread":{"model":model}}),
        &[settings::Widget::Model],
        &mut background::Background::default(),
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
fn context_and_model_are_fresh_across_threads() {
    use settings::Widget::*;
    let mut facts = background::Background::default();
    let draw = |id: usize, facts: &mut background::Background| {
        let name = format!("thread-{id}");
        let snapshot = json!({"thread":{"id":id.to_string(), "model":{"id":name},
            "usage":{"context":{"context_window_size":258400}}}});
        let tree = render::tree(&snapshot, &[Model, Window], facts);
        let runs = &tree["children"][0]["children"][0]["children"];
        assert_eq!(runs[0]["children"][0], format!("Model: {name}"));
        assert_eq!(
            runs[1],
            json!({"type":"text","props":{"preserveWhitespace":true,"color":"#5f5f5f"},"children":["Win: 258.4k"]})
        );
    };
    for i in 0..300 {
        draw(i, &mut facts);
    }
    draw(0, &mut facts);
}
