/** The model server a run talks to. It records every request and answers each turn with a fixed text. */

export interface ModelRequest {
  readonly path: string;
  /** Parsed JSON, or the raw text when it is not JSON. */
  readonly body: unknown;
  /** Codex's own request for a session title, which no step asked for. */
  readonly title: boolean;
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Codex's rate limits come from these headers, so the footer has usage to show. */
function responseHeaders(): Record<string, string> {
  const now = Math.floor(Date.now() / 1000);
  return {
    "content-type": "text/event-stream",
    "x-codex-primary-used-percent": "42",
    "x-codex-primary-window-minutes": "300",
    "x-codex-primary-reset-at": String(now + 7200),
    "x-codex-secondary-used-percent": "17",
    "x-codex-secondary-window-minutes": "10080",
    "x-codex-secondary-reset-at": String(now + 200_000),
  };
}

function answer(id: number, text: string): string {
  const item = { type: "message", role: "assistant", id: `msg_${id}`, content: [{ type: "output_text", text }] };
  const usage = {
    input_tokens: 18_600, input_tokens_details: { cached_tokens: 12_000 },
    output_tokens: 700, output_tokens_details: { reasoning_tokens: 100 }, total_tokens: 19_300,
  };
  const events = [
    { type: "response.created", response: { id: `resp_${id}` } },
    { type: "response.output_item.done", item },
    { type: "response.completed", response: { id: `resp_${id}`, usage } },
  ];
  return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
}

/** Answers the n-th turn with `Mock reply n.`; title requests are answered apart so they do not count. */
export function mockModel(): { readonly port: number; readonly requests: ModelRequest[]; stop(): void } {
  const requests: ModelRequest[] = [];
  let turns = 0;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const path = new URL(request.url).pathname;
      const body = parsed(await request.text());
      const format = (body as { text?: { format?: { type?: string } } } | null)?.text?.format;
      const title = format?.type === "json_schema";
      requests.push({ path, body, title });
      if (!path.endsWith("/responses")) return Response.json({ data: [], models: [] });
      const text = title ? JSON.stringify({ title: "Mock title" }) : `Mock reply ${++turns}.`;
      return new Response(answer(requests.length, text), { headers: responseHeaders() });
    },
  });
  return { port: server.port!, requests, stop: () => void server.stop(true) };
}
