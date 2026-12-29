/** Preloaded by `bun test`: one temporary folder for the whole run, deleted at its end. */
import { afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Capture the cross-run download cache before redirecting per-run scratch files.
import "./live/stock";

const dir = mkdtempSync(join(tmpdir(), "cxt-"));
process.env.TMPDIR = dir;
afterAll(() => rmSync(dir, { recursive: true, force: true }));
