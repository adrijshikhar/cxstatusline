// rust-anything generates strings. Exercise the objects inside those strings too.
import { readFileSync } from "node:fs";

const golden = readFileSync(new URL("../../test/fixtures/payload-v1.json", import.meta.url), "utf8");
const emit = text => console.log(JSON.stringify({ fn: "parsePayload", args: [text] }));
const payload = sections => emit(JSON.stringify({ payload_version: 1, ...sections }));

emit(golden);
emit('{"payload_version":1e0}');
emit('{"payload_version":2,"payload_version":1}');
emit('{"payload_version":1,"model":{"name":"🚀","reasoning":"低"}}');
for (const text of ["", "bad json", "[]", "null", "{}", "true", "42"]) emit(text);
for (const version of [2, "1", null, false, {}, [1, null, 2], 1e-7]) payload({ payload_version: version });
payload({});
payload({ git: { changes: { additions: 0 } } });
payload({ git: { changes: { additions: 1, deletions: false } } });
payload({ usage: { five_hour: {}, weekly: { used: "bad", resets_at: true } } });
const { payload_version, ...sections } = JSON.parse(golden);
for (const [name, values] of Object.entries(sections)) {
  for (const value of [null, [], {}, "wrong", false, 0]) payload({ [name]: value });
  for (const field of Object.keys(values)) {
    for (const value of [null, false, [], {}, 0, ""]) {
      payload({ [name]: { ...values, [field]: value, unknown: true }, future: {} });
    }
  }
}
emit('{"payload_version":1,"usage":{"input_tokens":1e400,"weekly":{"used":-1e400}}}');
emit('{"payload_version":1e400}');
payload({ git: { pr: { "$serde_json::private::Number": "5" } } });
