// Values that are slow to get (git, gh, the user's own commands) for a process
// that must answer every read at once: a read takes what is already known and,
// when that is old, starts a run for a later read.

export interface FactRequest<T> {
    readonly ttlMs: number; // run again when the last finished run is older than this
    readonly revision?: string; // run again sooner when it differs from the last run's, at most once per 1000 ms
    readonly timeoutMs?: number; // default 10_000
    run(signal: AbortSignal): Promise<T>;
}

interface Entry {
    readonly value?: unknown;
    readonly running: boolean;
    readonly startedAt: number;
    readonly finishedAt: number;
    readonly revision: string | undefined;
    readonly failures: number;
}

const DEFAULT_MAX_ENTRIES = 200;
const DEFAULT_TIMEOUT_MS = 10_000;
const REVISION_INTERVAL_MS = 1_000;
const MIN_BACKOFF_BASE_MS = 1_000;
const MAX_BACKOFF_MS = 60_000;

function isDue(entry: Entry, request: FactRequest<unknown>, now: number): boolean {
    if (entry.running) {
        return false;
    }
    // A failing fact waits out its backoff even when the revision moves.
    if (entry.failures > 0) {
        const backoff = Math.max(request.ttlMs, MIN_BACKOFF_BASE_MS) * 2 ** entry.failures;
        return now - entry.finishedAt >= Math.min(MAX_BACKOFF_MS, backoff);
    }
    return now - entry.finishedAt > request.ttlMs
        || (request.revision !== entry.revision && now - entry.startedAt >= REVISION_INTERVAL_MS);
}

// Settles as soon as the time is up, so a run that ignores its signal cannot
// hold its key forever, and whatever an aborted run returns is discarded.
function runWithTimeout<T>(request: FactRequest<T>): Promise<T> {
    const controller = new AbortController();
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
            reject(new Error('timed out'));
            controller.abort();
        }, request.timeoutMs ?? DEFAULT_TIMEOUT_MS);
        Promise.resolve()
            .then(() => request.run(controller.signal))
            .then(resolve, reject)
            .finally(() => clearTimeout(timer));
    });
}

export class BackgroundFacts {
    private readonly now: () => number;
    private readonly maxEntries: number;
    // In order of use, least recent first
    private readonly entries = new Map<string, Entry>();

    constructor(options: { readonly now?: () => number; readonly maxEntries?: number } = {}) {
        this.now = options.now ?? Date.now;
        this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
    }

    /** The last known value, or undefined before the first one. Never waits, never throws. */
    get<T>(key: string, request: FactRequest<T>): T | undefined {
        const entry = this.entries.get(key);
        if (entry) {
            this.entries.delete(key);
            this.entries.set(key, entry);
        } else if (!this.makeRoom()) {
            return undefined;
        }

        if (!entry || isDue(entry, request, this.now())) {
            this.start(key, request, entry);
        }
        return entry?.value as T | undefined;
    }

    /** false when every entry is running, so none can be dropped. */
    private makeRoom(): boolean {
        if (this.entries.size < this.maxEntries) {
            return true;
        }
        for (const [key, entry] of this.entries) {
            if (!entry.running) {
                this.entries.delete(key);
                return true;
            }
        }
        return false;
    }

    private start<T>(key: string, request: FactRequest<T>, previous: Entry | undefined): void {
        this.entries.set(key, {
            value: previous?.value,
            running: true,
            startedAt: this.now(),
            finishedAt: previous?.finishedAt ?? 0,
            revision: request.revision,
            failures: previous?.failures ?? 0
        });
        void runWithTimeout(request).then(
            value => this.finish(key, { value, failures: 0 }),
            () => this.finish(key, { failures: (previous?.failures ?? 0) + 1 })
        );
    }

    private finish(key: string, outcome: Partial<Entry>): void {
        const entry = this.entries.get(key);
        if (entry) {
            this.entries.set(key, { ...entry, ...outcome, running: false, finishedAt: this.now() });
        }
    }
}
