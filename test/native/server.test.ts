import { afterEach, beforeEach, describe, expect, it, spyOn, type Mock } from "bun:test";
import { PassThrough } from "node:stream";
import { serve } from "../../src/native/server";
import type { UiNode } from "../../src/native/tree";

const STATE = "com.openai/codex-statusline-state";
const FAILED = "cxstatusline: footer failed, run cxstatusline doctor";
const echo = (snapshot: unknown): UiNode => JSON.stringify(snapshot) ?? "no snapshot";

const request = (id: number | string, method: string, params?: unknown) => ({ jsonrpc: "2.0", id, method, params });
const read = (id: number, snapshot?: unknown) =>
  request(id, "resources/read", { uri: "ui://cxstatusline/footer", _meta: { [STATE]: snapshot } });
const line = (message: unknown) => `${JSON.stringify(message)}\n`;
const answer = (id: unknown, result: unknown) => ({ jsonrpc: "2.0", id, result });
const footer = (id: unknown, tree: UiNode) =>
  answer(id, { contents: [{ uri: "ui://cxstatusline/footer", mimeType: "application/json", text: JSON.stringify(tree) }] });
const failure = (id: unknown, code: number) => ({ jsonrpc: "2.0", id, error: { code, message: expect.any(String) } });

function start(render: (snapshot: unknown) => UiNode = echo) {
  const input = new PassThrough();
  const output = new PassThrough();
  let written = "";
  output.setEncoding("utf8");
  output.on("data", (chunk: string) => { written += chunk; });
  const done = serve({ input, output, version: "1.2.3", render });
  const answers = async (): Promise<unknown[]> => {
    input.end();
    await done;
    await new Promise((resolve) => setImmediate(resolve));
    expect(written === "" || written.endsWith("\n")).toBe(true);
    return written.split("\n").filter(Boolean).map((text) => JSON.parse(text));
  };
  return { input, output, done, answers };
}

async function exchange(messages: readonly unknown[], render?: (snapshot: unknown) => UiNode): Promise<unknown[]> {
  const server = start(render);
  for (const message of messages) server.input.write(line(message));
  return server.answers();
}

describe("serve", () => {
  let logged: Mock<typeof console.error>;
  beforeEach(() => { logged = spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { logged.mockRestore(); });

  it("answers initialize with our protocol, capabilities, name and version", async () => {
    expect(await exchange([request(1, "initialize", { protocolVersion: "2024-11-05" })])).toEqual([
      answer(1, {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: "cxstatusline", version: "1.2.3" },
      }),
    ]);
  });

  it("lists exactly the one tool", async () => {
    expect(await exchange([request("a", "tools/list")])).toStrictEqual([
      answer("a", {
        tools: [{
          name: "statusline",
          title: "cxstatusline",
          description: "Shows the cxstatusline footer.",
          inputSchema: { type: "object", properties: {} },
          _meta: {
            "openai/ui": { entrypoints: [{ type: "statusline", resourceUri: "ui://cxstatusline/footer" }] },
            ui: { visibility: ["app"] },
          },
        }],
      }),
    ]);
  });

  it("renders the snapshot Codex sends with a read", async () => {
    const snapshot = { threadId: "t1" };
    expect(await exchange([read(1, snapshot)])).toEqual([footer(1, JSON.stringify(snapshot))]);
  });

  it("answers a read without a snapshot, whatever its parameters are", async () => {
    const params = [undefined, null, 5, "x", [], {}, { _meta: null }, { uri: "ui://other" }];
    const answers = await exchange(params.map((value, id) => request(id, "resources/read", value)));
    expect(answers).toEqual(params.map((_, id) => footer(id, "no snapshot")));
  });

  it("answers a read with the failure text when render throws, then carries on", async () => {
    let calls = 0;
    const render = (): UiNode => {
      if (++calls === 1) throw new Error("boom");
      return "fine";
    };
    expect(await exchange([read(1), read(2)], render)).toEqual([footer(1, FAILED), footer(2, "fine")]);
    expect(logged.mock.calls).toEqual([["boom"]]);
  });

  it("logs only the type of a thrown value that is not an Error", async () => {
    const render = (): UiNode => { throw { token: "secret" }; };
    expect(await exchange([read(1)], render)).toEqual([footer(1, FAILED)]);
    expect(logged.mock.calls).toEqual([["non-Error object"]]);
  });

  it("answers a read with the failure text when the tree cannot be written as JSON", async () => {
    const render = () => ({ type: "text", props: { size: 1n } }) as UiNode;
    expect(await exchange([read(1)], render)).toEqual([footer(1, FAILED)]);
  });

  it("answers the other methods Codex may call", async () => {
    const methods = ["ping", "resources/list", "resources/templates/list", "tools/call"];
    expect(await exchange(methods.map((method, id) => request(id, method)))).toEqual([
      answer(0, {}),
      answer(1, { resources: [] }),
      answer(2, { resourceTemplates: [] }),
      answer(3, { content: [{ type: "text", text: "The footer is shown by Codex." }] }),
    ]);
  });

  it("refuses unknown methods, also ones named like object properties", async () => {
    const methods = ["server/discover", "toString", "__proto__"];
    expect(await exchange(methods.map((method, id) => request(id, method))))
      .toEqual(methods.map((_, id) => failure(id, -32601)));
  });

  it("gives no answer to notifications or to messages that are not requests", async () => {
    const messages = [
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", method: "resources/read" },
      { jsonrpc: "2.0", id: 1, result: {} },
      null, 5, "text", [],
    ];
    expect(await exchange([...messages, request(2, "ping")])).toEqual([answer(2, {})]);
  });

  // Writing such an id back would overflow the stack.
  it("survives an id that is not a string, a number or null", async () => {
    const server = start();
    const deep = "[".repeat(100_000) + "]".repeat(100_000);
    server.input.write(`{"jsonrpc":"2.0","id":${deep},"method":"ping"}\n${line(request(2, "ping"))}`);
    expect(await server.answers()).toEqual([answer(2, {})]);
  });

  it("answers invalid JSON with a parse error and reads the next message", async () => {
    const server = start();
    server.input.write("{nope\n\n");
    server.input.write(line(request(1, "ping")));
    expect(await server.answers()).toEqual([failure(null, -32700), answer(1, {})]);
  });

  it("joins a message split across chunks and splits two in one chunk", async () => {
    const server = start();
    const first = line(request(1, "ping"));
    server.input.write(first.slice(0, 7));
    server.input.write(first.slice(7) + line(request(2, "ping")));
    expect(await server.answers()).toEqual([answer(1, {}), answer(2, {})]);
  });

  it("keeps a multi-byte character split across chunks whole", async () => {
    const server = start();
    const bytes = Buffer.from(line(read(1, "a😀b")));
    const inside = bytes.indexOf(Buffer.from("😀")) + 2;
    server.input.write(bytes.subarray(0, inside));
    server.input.write(bytes.subarray(inside));
    expect(await server.answers()).toEqual([footer(1, '"a😀b"')]);
  });

  // JSON allows these two unescaped, so they must not end a message.
  it("splits messages at newlines only", async () => {
    const snapshot = "a\u2028b\u2029c";
    expect(await exchange([read(1, snapshot)])).toEqual([footer(1, JSON.stringify(snapshot))]);
  });

  it("answers the complete messages when the input ends in the middle of one", async () => {
    const server = start();
    server.input.write(line(request(1, "ping")) + line(request(2, "ping")) + '{"jsonrpc":"2.0","id":3,"meth');
    expect(await server.answers()).toEqual([answer(1, {}), answer(2, {})]);
  });

  it("resolves when the input fails", async () => {
    const server = start();
    server.input.destroy(new Error("broken"));
    await server.done;
  });

  for (const [state, close] of [
    ["ended", (output: PassThrough) => output.end()],
    ["destroyed", (output: PassThrough) => output.destroy()],
    ["failed", (output: PassThrough) => output.destroy(new Error("EPIPE"))],
  ] as const) {
    it(`does not throw when the output has ${state}`, async () => {
      const server = start();
      close(server.output);
      server.input.write(line(request(1, "ping")));
      server.input.write(line(request(2, "ping")));
      expect(await server.answers()).toEqual([]);
    });
  }
});
