import { createReadStream, createWriteStream, mkdirSync, type WriteStream } from "node:fs";
import { dirname, join } from "node:path";
import { createGunzip } from "node:zlib";
import { Parser, type EntryData } from "tar";
import type { ArchiveEntry } from "../distribution";
import { modeFor } from "../distribution";

/**
 * Parse-only tar handling: `tar.Parser` hands us type, name, size and mode of every entry *before*
 * a single byte is written, so nothing is created on disk until the entry has passed the allowlist.
 * `tar.x`/`extract` would write first and ask later, so it is never used here.
 */

/** What the caller expects to find: the manifest's `files` map (exact paths, declared sizes). */
type Expected = Readonly<Record<string, ArchiveEntry>>;

/** Untrusted archive metadata is only ever compared against these; it never sets them. */
export const EXTRACTED_TOTAL_LIMIT = 2 * 1024 * 1024 * 1024;
export const LEGAL_TOTAL_LIMIT = 16 * 1024 * 1024;

const EXECUTABLE_MODE = 0o755;
const LEGAL_MODE = 0o644;

function isExecutable(name: string): boolean {
  return modeFor(name) === 0o755;
}

/** Archive-controlled text must never reach a message unbounded or with control characters. */
function quoteName(name: string): string {
  return JSON.stringify(name.replace(/[\u0000-\u001f\u007f]/g, "?").slice(0, 120));
}

function toError(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error(String(cause));
}

/** Running totals that the untrusted header sizes are charged against. */
interface Budget {
  total: number;
  legal: number;
}

/**
 * Everything decided from the header alone. Returns the reason to reject, or null to accept.
 * Sizes here are *declared* - the write below still refuses an entry whose body does not match.
 */
function rejectionReason(entry: EntryData, seen: Set<string>, budget: Budget, expected: Expected): string | null {
  const name = entry.path;
  if (entry.type !== "File") {
    return `archive entry ${quoteName(name)} is a ${entry.type}, not a regular file`;
  }
  // `entry.path` only normalises Windows separators, so the header name is compared verbatim:
  // "../evil", "/etc/passwd", "./" and any path the manifest did not list all fail this test.
  if (!Object.hasOwn(expected, name) || entry.header.path !== name) {
    return `archive entry ${quoteName(name)} is not listed in the release manifest`;
  }
  if (seen.has(name)) return `archive contains ${quoteName(name)} more than once`;
  if (entry.linkpath) return `archive entry ${quoteName(name)} carries a link target`;

  const size = entry.size;
  if (!Number.isSafeInteger(size) || size < 0) return `archive entry ${quoteName(name)} declares an unusable size`;
  if (size !== expected[name]!.size) {
    return `archive entry ${quoteName(name)} declares ${size} bytes but the manifest records ${expected[name]!.size}`;
  }
  const executable = isExecutable(name);
  if (executable && size === 0) return `archive entry ${quoteName(name)} is an empty executable`;
  const mode = entry.mode ?? entry.header.mode ?? 0;
  if (executable && (mode & 0o111) === 0) return `archive entry ${quoteName(name)} has no executable mode bit`;

  if (budget.total + size > EXTRACTED_TOTAL_LIMIT) {
    return `archive entry ${quoteName(name)} exceeds the ${EXTRACTED_TOTAL_LIMIT}-byte extraction limit`;
  }
  if (!executable && budget.legal + size > LEGAL_TOTAL_LIMIT) {
    return `archive entry ${quoteName(name)} exceeds the ${LEGAL_TOTAL_LIMIT}-byte legal-text limit`;
  }
  budget.total += size;
  if (!executable) budget.legal += size;
  return null;
}

/** One accepted entry being streamed to disk, with the handle needed to tear it down on failure. */
interface ActiveWrite {
  readonly sink: WriteStream;
  readonly name: string;
  readonly expectedSize: number;
  readonly done: Promise<void>;
  error: Error | null;
  abort(cause: Error): void;
}

function openWrite(entry: EntryData, staging: string): ActiveWrite {
  const name = entry.path;
  const expectedSize = entry.size;
  const mode = isExecutable(name) ? EXECUTABLE_MODE : LEGAL_MODE;
  // Nested members (`bin/codex`) need their directory; the name already passed the manifest's
  // path rules, so this can only create directories inside `staging`.
  const target = join(staging, name);
  if (name.includes("/")) mkdirSync(dirname(target), { recursive: true });
  // "wx": a name is only ever written once, so a duplicate slipping past the check still cannot
  // overwrite bytes that were already verified.
  const sink: WriteStream = createWriteStream(target, { mode, flags: "wx" });
  const write: ActiveWrite = {
    sink,
    name,
    expectedSize,
    error: null,
    done: Promise.resolve(),
    abort: (cause) => {
      write.error ??= cause;
      sink.destroy(cause);
    },
  };
  const done = new Promise<void>((resolve, reject) => {
    sink.on("error", (err) => {
      const error = toError(err);
      write.error ??= error;
      reject(error);
    });
    sink.on("finish", () => {
      if (sink.bytesWritten !== expectedSize) {
        const error = new Error(`archive entry ${quoteName(name)} ended after ${sink.bytesWritten} of ${expectedSize} bytes`);
        write.error ??= error;
        reject(error);
        return;
      }
      resolve();
    });
  });
  // Attach a no-op handler so errors that fire while the parser is moving are observed when
  // `finishWrite` or the `catch` block awaits `done`, never as an unhandled rejection.
  done.catch(() => {});
  (write as { done: Promise<void> }).done = done;
  return write;
}

function writeChunk(write: ActiveWrite, chunk: Uint8Array): Promise<void> {
  if (write.error !== null) return Promise.reject(write.error);
  const ok = write.sink.write(chunk);
  if (ok) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const cleanup = (): void => {
      write.sink.off("drain", onDrain);
      write.sink.off("error", onError);
      write.sink.off("close", onClose);
    };
    const onDrain = (): void => {
      cleanup();
      resolve();
    };
    const onError = (err: unknown): void => {
      cleanup();
      reject(toError(err));
    };
    const onClose = (): void => {
      cleanup();
      if (write.error !== null) reject(write.error);
      else resolve();
    };
    write.sink.once("drain", onDrain);
    write.sink.once("error", onError);
    write.sink.once("close", onClose);
  });
}

async function finishWrite(write: ActiveWrite): Promise<void> {
  if (write.error !== null) throw write.error;
  write.sink.end();
  await write.done;
}

/** Drive the gunzip -> pull parser pipeline, accepting or rejecting each entry from its header alone. */
async function parseArchive(archivePath: string, staging: string, expected: Expected): Promise<void> {
  const seen = new Set<string>();
  const budget: Budget = { total: 0, legal: 0 };
  const source = createReadStream(archivePath);
  const gunzip = createGunzip();
  source.on("error", (err) => gunzip.destroy(err));
  source.pipe(gunzip);

  // strict: node-tar warnings (bad checksum, truncated archive, unknown header) throw from next().
  const parser = new Parser({ strict: true });
  const state: { active: ActiveWrite | null; sawEnd: boolean } = { active: null, sawEnd: false };

  const drain = async (): Promise<void> => {
    for (;;) {
      const event = parser.next();
      if (event === undefined) return;
      if (event.type === "entry") {
        const reason = rejectionReason(event.entry, seen, budget, expected);
        if (reason !== null) throw new Error(reason);
        seen.add(event.entry.path);
        state.active = openWrite(event.entry, staging);
      } else if (event.type === "body") {
        if (state.active === null) throw new Error("archive produced entry data without a header");
        await writeChunk(state.active, event.data);
      } else if (event.type === "entryEnd") {
        if (state.active !== null) {
          const done = state.active;
          state.active = null;
          await finishWrite(done);
        }
      } else if (event.type === "end") {
        state.sawEnd = true;
      }
    }
  };

  try {
    for await (const chunk of gunzip) {
      parser.push(chunk as Uint8Array);
      await drain();
    }
    parser.end();
    await drain();
    if (state.active !== null) {
      const done = state.active;
      state.active = null;
      await finishWrite(done);
    }
    if (!state.sawEnd) {
      throw new Error("archive ended unexpectedly");
    }
    const missing = Object.keys(expected).filter((name) => !seen.has(name));
    if (missing.length > 0) {
      throw new Error(`archive is missing ${missing.join(", ")}`);
    }
  } catch (e) {
    const error = toError(e);
    if (state.active !== null) {
      state.active.abort(error);
      await state.active.done.catch(() => {});
    }
    throw error;
  } finally {
    source.destroy();
    gunzip.destroy();
  }
}

/**
 * Gunzip `archivePath` with node:zlib, validate every tar entry against `files` (the release
 * manifest's member map: exact paths, declared sizes, executable bit iff `modeFor` says so), and
 * write the accepted files into `staging`. Rejects on the first violation; the caller owns removing
 * `staging` afterwards.
 */
export async function extractArchive(archivePath: string, staging: string, files: Readonly<Record<string, ArchiveEntry>>): Promise<void> {
  await parseArchive(archivePath, staging, files);
}
