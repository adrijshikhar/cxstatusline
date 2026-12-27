import pkg from "../package.json";

declare const CXSTATUSLINE_VERSION: string | undefined;
declare const CXSTATUSLINE_SOURCE_COMMIT: string | null | undefined;

/** Stamped by `scripts/build.ts` via Bun's `define`; source runs use package.json. */
export const VERSION: string = typeof CXSTATUSLINE_VERSION === "string" ? CXSTATUSLINE_VERSION : pkg.version;

/**
 * The commit of the cxstatusline checkout this bundle was built from, or null.
 * Why the `typeof` guards: outside a bundle these identifiers do not exist at all, and a bare
 * reference would be a ReferenceError. Null is the honest answer for a source run.
 */
export const SOURCE_COMMIT: string | null =
  typeof CXSTATUSLINE_SOURCE_COMMIT === "string" && /^[0-9a-f]{40}$/.test(CXSTATUSLINE_SOURCE_COMMIT)
    ? CXSTATUSLINE_SOURCE_COMMIT
    : null;
