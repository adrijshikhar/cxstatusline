import { finished, type Readable, type Writable } from 'node:stream';

import { messageOf } from './message-of';
import { FAILED_FOOTER, RESOURCE_URI, SERVER_NAME, TOOL_NAME } from './names';
import type { UiNode } from './tree';

/**
 * The MCP server behind the footer. Codex stops the footer for the whole conversation after one
 * answer it cannot use, and does not restart a server that has exited, so nothing here may fail.
 */
export interface ServerOptions {
    readonly input: Readable;
    readonly output: Writable;
    readonly version: string;
    readonly render: (snapshot: unknown) => UiNode;
}

type Outcome = { readonly result: object } | { readonly error: { readonly code: number; readonly message: string } };

const PROTOCOL_VERSION = '2025-06-18';
export const SNAPSHOT_KEY = 'com.openai/codex-statusline-state';
const PARSE_ERROR = -32700;
const METHOD_NOT_FOUND = -32601;
const TOOL = {
    name: TOOL_NAME,
    title: SERVER_NAME,
    description: 'Shows the cxstatusline footer.',
    inputSchema: { type: 'object', properties: {} },
    _meta: {
        'openai/ui': { entrypoints: [{ type: 'statusline', resourceUri: RESOURCE_URI }] },
        ui: { visibility: ['app'] }
    }
};

/** Never fails: a footer that says so is better than none for the rest of the conversation. */
function footerText(render: ServerOptions['render'], params: unknown): string {
    try {
        const meta = (params as { _meta?: Record<string, unknown> } | null | undefined)?._meta;
        return JSON.stringify(render(meta?.[SNAPSHOT_KEY]));
    } catch (error) {
        console.error(messageOf(error));
        return JSON.stringify(FAILED_FOOTER);
    }
}

function outcomeOf(method: string, params: unknown, { version, render }: ServerOptions): Outcome {
    switch (method) {
        case 'initialize':
            return {
                result: {
                    protocolVersion: PROTOCOL_VERSION,
                    capabilities: { tools: {}, resources: {} },
                    serverInfo: { name: SERVER_NAME, version }
                }
            };
        case 'resources/read':
            return { result: { contents: [{ uri: RESOURCE_URI, mimeType: 'application/json', text: footerText(render, params) }] } };
        case 'tools/list':
            return { result: { tools: [TOOL] } };
        case 'tools/call':
            return { result: { content: [{ type: 'text', text: 'The footer is shown by Codex.' }] } };
        case 'resources/list':
            return { result: { resources: [] } };
        case 'resources/templates/list':
            return { result: { resourceTemplates: [] } };
        case 'ping':
            return { result: {} };
        default:
            return { error: { code: METHOD_NOT_FOUND, message: `Method not found: ${method}` } };
    }
}

/** The answer to one line, or nothing for what asks for none: notifications, responses and blank lines. */
function answerTo(line: string, options: ServerOptions): object | undefined {
    if (!line.trim())
        return undefined;
    let message: unknown;
    try {
        message = JSON.parse(line);
    } catch {
        return { jsonrpc: '2.0', id: null, error: { code: PARSE_ERROR, message: 'Parse error' } };
    }
    const { id, method, params } = (message ?? {}) as { id?: unknown; method?: unknown; params?: unknown };
    // No other kind of id is a request's, and a deeply nested one cannot be written back.
    if (!(typeof id === 'string' || typeof id === 'number' || id === null) || typeof method !== 'string')
        return undefined;
    return { jsonrpc: '2.0', id, ...outcomeOf(method, params, options) };
}

/** Answers one JSON message per line until the input ends. */
export function serve(options: ServerOptions): Promise<void> {
    const { input, output } = options;
    let unfinished = '';
    // Codex may close its end first. The listener stays, because the error can arrive late.
    output.on('error', () => {});
    // Decodes across chunks, so a character split between two of them stays whole.
    input.setEncoding('utf8');
    input.on('data', (chunk: string) => {
        // Not readline: it also splits at U+2028 and U+2029, which JSON allows inside a string.
        const lines = (unfinished + chunk).split('\n');
        unfinished = lines.pop()!;
        for (const line of lines) {
            const answer = answerTo(line, options);
            if (answer)
                output.write(`${JSON.stringify(answer)}\n`);
        }
    });
    // A failed input has ended too, so the error is not passed on.
    return new Promise(resolve => finished(input, { writable: false }, () => resolve()));
}
