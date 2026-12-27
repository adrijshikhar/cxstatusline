import { spawn, type ChildProcess } from 'node:child_process';

import { MAX_OUTPUT_BYTES, type CommandResult } from '../widgets/shared/command-runner';

export interface ProgramRequest {
    readonly file: string;
    readonly args: readonly string[];
    readonly signal: AbortSignal;
    readonly cwd?: string;
    readonly input?: string;
    readonly env?: NodeJS.ProcessEnv;
    readonly shell?: boolean;
    readonly stderr?: boolean; // return it too; it is discarded otherwise
    readonly encoding?: 'utf8' | 'latin1';
    readonly maxOutputBytes?: number; // of stdout; MAX_OUTPUT_BYTES when absent
}

export type ProgramRunner = (request: ProgramRequest) => Promise<CommandResult>;

function failure(error: unknown): CommandResult {
    return { status: null, signal: null, stdout: '', errorCode: (error as NodeJS.ErrnoException).code ?? 'UNKNOWN' };
}

// The child leads its own process group, so whatever it started dies with it.
function killTree(child: ChildProcess): void {
    try {
        if (child.pid !== undefined) {
            process.kill(-child.pid, 'SIGKILL');
        } else {
            child.kill('SIGKILL');
        }
    } catch {
        // The group is already gone.
    }
    // Something that left the group may still hold the pipe open.
    child.stdout?.destroy();
    child.stderr?.destroy();
}

function collect(child: ChildProcess, request: ProgramRequest): Promise<CommandResult> {
    const chunks: Buffer[] = [];
    let size = 0;
    let errorCode: string | undefined;
    const abort = () => killTree(child);
    const limit = request.maxOutputBytes ?? MAX_OUTPUT_BYTES;
    request.signal.addEventListener('abort', abort, { once: true });

    child.stdout?.on('data', (chunk: Buffer) => {
        const kept = chunk.subarray(0, limit - size);
        chunks.push(kept);
        size += kept.length;
        if (kept.length < chunk.length) {
            errorCode = 'ENOBUFS';
            killTree(child);
        }
    });
    const errors: Buffer[] = [];
    let errorSize = 0;
    // Only its start is kept: a long complaint does not make the answer wrong.
    child.stderr?.on('data', (chunk: Buffer) => {
        const kept = chunk.subarray(0, MAX_OUTPUT_BYTES - errorSize);
        errors.push(kept);
        errorSize += kept.length;
    });
    // A program may exit without reading its input.
    child.stdin?.on('error', () => {});
    child.stdin?.end(request.input ?? '');

    return new Promise(resolve => {
        const settle = (result: CommandResult) => {
            request.signal.removeEventListener('abort', abort);
            resolve(result);
        };
        child.on('error', error => settle(failure(error)));
        child.on('close', (status, signal) => {
            const killed = request.signal.aborted;
            settle({
                status: killed ? null : status,
                signal: killed ? 'SIGKILL' : signal,
                stdout: Buffer.concat(chunks).toString(request.encoding ?? 'utf8'),
                ...(request.stderr ? { stderr: Buffer.concat(errors).toString('utf8') } : {}),
                errorCode
            });
        });
    });
}

/** Never rejects: every failure is in the result. */
export const runProgram: ProgramRunner = async (request) => {
    if (request.signal.aborted) {
        return { status: null, signal: 'SIGKILL', stdout: '' };
    }

    try {
        const child = spawn(request.file, [...request.args], {
            cwd: request.cwd,
            env: request.env ?? process.env,
            shell: request.shell ?? false,
            detached: true,
            stdio: ['pipe', 'pipe', request.stderr ? 'pipe' : 'ignore']
        });
        return await collect(child, request);
    } catch (error) {
        return failure(error);
    }
};
