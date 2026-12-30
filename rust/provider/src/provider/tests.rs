use super::*;
use std::io::BufReader;
fn serve(input: impl BufRead, output: &mut Vec<u8>) -> io::Result<()> {
    let mut footer = Footer::default();
    read_requests(input, |line| {
        if let Some(reply) = answer(&String::from_utf8_lossy(&line), &mut footer) {
            writeln!(output, "{reply}").unwrap();
        }
        true
    })
}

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
