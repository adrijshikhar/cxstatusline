/**
 * The smallest statusline provider a stock Codex accepts: newline-delimited MCP over stdio, one
 * tool that names a resource, one resource that is the footer's tree. It exists to prove the
 * harness, so it knows nothing about cxstatusline.
 *
 * `FIXTURE_LABEL` is shown in the footer: it is how a run proves its environment arrived.
 */
import { createInterface } from "node:readline";

const URI = "ui://fixture/footer";
const TOOL = {
  name: "statusline",
  inputSchema: { type: "object", properties: {} },
  _meta: { "openai/ui": { entrypoints: [{ type: "statusline", resourceUri: URI }] } },
};

function footer(): object {
  const label = process.env.FIXTURE_LABEL ?? "unset";
  return { type: "row", props: { gap: 0 }, children: [{ type: "text", children: [`FIXTURE-FOOTER ${label}`] }] };
}

const answers: Record<string, () => object> = {
  initialize: () => ({
    protocolVersion: "2025-06-18",
    capabilities: { tools: {}, resources: {} },
    serverInfo: { name: "fixture", version: "1.0" },
  }),
  ping: () => ({}),
  "tools/list": () => ({ tools: [TOOL] }),
  "tools/call": () => ({ content: [{ type: "text", text: URI }] }),
  "resources/list": () => ({ resources: [{ name: "footer", uri: URI, mimeType: "application/json" }] }),
  "resources/templates/list": () => ({ resourceTemplates: [] }),
  "resources/read": () => ({ contents: [{ uri: URI, mimeType: "application/json", text: JSON.stringify(footer()) }] }),
};

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method } = JSON.parse(line) as { id?: unknown; method: string };
  if (id === undefined) continue;
  const answer = answers[method];
  const body = answer ? { result: answer() } : { error: { code: -32601, message: "Method not found" } };
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, ...body })}\n`);
}
